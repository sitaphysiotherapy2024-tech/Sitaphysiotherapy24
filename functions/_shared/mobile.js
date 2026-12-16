export function mobileDigits(value) {
  if (typeof value !== "string" || value.length>32 || !/^\+?[\d ()\s.-]+$/.test(value.trim())) return "";
  let digits = value.replace(/\D/g,"");
  if (digits.length===12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length===11 && digits.startsWith("0")) digits = digits.slice(1);
  if (value.trim().startsWith("+") && !/^91\d{10}$/.test(value.replace(/\D/g,""))) return "";
  return /^\d{10}$/.test(digits) ? digits : "";
}
