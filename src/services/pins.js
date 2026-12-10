// The rules for every new PIN (set by a leader, reset, or chosen by the person): 6 to 8
// digits and not an easy guess. Existing shorter PINs still sign in. The page checks the
// same rules (index.html pinProblem) so people are told before saving.
const COMMON_PINS = new Set(["112233", "121212", "123123", "123321", "147258", "159753", "102030", "010203", "101010", "202020", "456789", "789456", "696969", "112211", "11223344", "12341234"]);

export function pinProblem(pin) {
  const p = String(pin ?? "");
  if (!/^\d{6,8}$/.test(p)) return "A PIN must be 6 to 8 digits";
  if (/^(\d)\1+$/.test(p)) return "Choose a harder PIN - not one digit repeated";
  const steps = [...p].slice(1).map((d, i) => (Number(d) - Number(p[i]) + 10) % 10);
  if (steps.every(s => s === 1) || steps.every(s => s === 9)) return "Choose a harder PIN - not a run like 123456";
  if (/^(\d\d)\1+$/.test(p) || /^(\d\d\d)\1+$/.test(p) || /^(\d{4})\1$/.test(p)) return "Choose a harder PIN - not a repeated pattern like 121212";
  if (COMMON_PINS.has(p)) return "Choose a harder PIN - that one is too common";
  return "";
}
