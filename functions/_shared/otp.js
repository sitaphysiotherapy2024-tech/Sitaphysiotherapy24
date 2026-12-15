const MAX_UINT32 = 0x100000000;
const OTP_SPACE = 1_000_000;
const ACCEPT_BELOW = Math.floor(MAX_UINT32 / OTP_SPACE) * OTP_SPACE;

export function generateOtp(randomSource = crypto) {
  const values = new Uint32Array(1);
  do {
    randomSource.getRandomValues(values);
  } while (values[0] >= ACCEPT_BELOW);
  return String(values[0] % OTP_SPACE).padStart(6, "0");
}
