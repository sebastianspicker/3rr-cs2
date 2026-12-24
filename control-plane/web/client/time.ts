/** Prints observation times; a time from another day carries its date. */
export function formatTime(value: string | null | undefined, missing = '--'): string {
  const time = new Date(value ?? '');
  if (Number.isNaN(time.getTime())) return missing;
  const clock = time.toLocaleTimeString();
  const today = time.toDateString() === new Date().toDateString();
  return today ? clock : `${time.toLocaleDateString()} ${clock}`;
}
