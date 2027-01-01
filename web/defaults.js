// Browsers expose an approximate processor count. Stay conservative when
// the hint is unavailable or points to a handheld device.
export function defaultWorkers(device) {
  if (device.userAgentData?.mobile || /Android|iPhone|iPod|iPad|Mobile/i.test(device.userAgent) ||
      (/Macintosh/i.test(device.userAgent) && device.maxTouchPoints > 1)) return 1;
  return device.hardwareConcurrency >= 4 ? 2 : 1;
}
