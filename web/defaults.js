function handheld(device) {
  return device.userAgentData?.mobile || /Android|iPhone|iPod|iPad|Mobile|Tablet/i.test(device.userAgent) ||
    (/Macintosh/i.test(device.userAgent) && device.maxTouchPoints > 1);
}

// Use desktop hints only to offer the choice. Unknown devices stay foreground-only.
export function desktop(device) {
  return !handheld(device) && /Macintosh|Windows NT|X11|CrOS|Linux/i.test(device.userAgent);
}

export function defaultWorkers(device) {
  return !handheld(device) && device.hardwareConcurrency >= 4 ? 2 : 1;
}
