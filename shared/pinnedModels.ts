export interface PinChange { id: string; checked: boolean }

export function changePin(ids: string[], pin: PinChange) {
  if (!pin.checked) return ids.filter(id => id !== pin.id);
  return ids.includes(pin.id) ? ids : [...ids, pin.id];
}
