import twilio from 'twilio';

// Numbers reserved for testing. They cannot receive a real SMS, so they are
// never handed to Twilio — sendSMS resolves without sending. The codes are used
// by the phone OTP flow in auth/phoneOTP.ts, which looks them up here so there
// is one list to maintain.
export const TEST_PHONE_NUMBERS: Record<string, string> = {
  '+16505551234': '123456',
};

export function isTestPhoneNumber(phone: string): boolean {
  return phone in TEST_PHONE_NUMBERS;
}

export async function sendSMS(to: string, body: string) {
  if (isTestPhoneNumber(to)) {
    console.log(`Skipping SMS to test number ${to}.`);
    return;
  }

  const client = twilio(
    process.env.TWILIO_ACCOUNT_SID!,
    process.env.TWILIO_AUTH_TOKEN!
  );
  await client.messages.create({
    body,
    from: process.env.TWILIO_PHONE_NUMBER!,
    to,
  });
}

/**
 * Sends a personalised message to many recipients. One bad number must not
 * stop the rest, and sends are chunked because Twilio throttles bursts from a
 * single sender number. Returns how many were delivered.
 */
export async function sendBulkSMS(
  recipients: { phone: string; body: string }[]
): Promise<number> {
  const CHUNK_SIZE = 10;
  let delivered = 0;

  for (let i = 0; i < recipients.length; i += CHUNK_SIZE) {
    const chunk = recipients.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(chunk.map((r) => sendSMS(r.phone, r.body)));
    results.forEach((result, j) => {
      if (result.status === 'rejected') {
        console.error(`Failed to SMS ${chunk[j].phone}:`, result.reason?.message ?? result.reason);
      } else {
        delivered++;
      }
    });
  }

  return delivered;
}
