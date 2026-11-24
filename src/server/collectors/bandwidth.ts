export interface CounterDeltaInput {
  previousValue: number | null;
  currentValue: number;
  elapsedSeconds: number;
  deviceRebooted?: boolean;
  is64Bit?: boolean;
}

export interface CounterDeltaResult {
  bps: number;
  resetDetected: boolean;
  wrapDetected: boolean;
}

const MAX_32BIT = 4294967295; // 2^32 - 1

export function calculateCounterDeltaBps(input: CounterDeltaInput): CounterDeltaResult {
  const { previousValue, currentValue, elapsedSeconds, deviceRebooted = false, is64Bit = true } = input;

  if (previousValue === null || previousValue < 0 || elapsedSeconds <= 0 || deviceRebooted) {
    return { bps: 0, resetDetected: deviceRebooted, wrapDetected: false };
  }

  if (currentValue >= previousValue) {
    const deltaBytes = currentValue - previousValue;
    const bps = (deltaBytes * 8) / elapsedSeconds;
    // Guard against absurd spikes (> 400 Gbps) from counter corruption
    if (!Number.isFinite(bps) || bps < 0 || bps > 400_000_000_000) {
      return { bps: 0, resetDetected: true, wrapDetected: false };
    }
    return { bps, resetDetected: false, wrapDetected: false };
  }

  // Current counter < previous counter: check 32-bit wrap vs counter reset
  if (!is64Bit && previousValue <= MAX_32BIT) {
    const wrappedDelta = MAX_32BIT - previousValue + currentValue + 1;
    const bps = (wrappedDelta * 8) / elapsedSeconds;
    // Only treat as wrap if resulting rate is realistic (< 40 Gbps)
    if (bps >= 0 && bps <= 40_000_000_000) {
      return { bps, resetDetected: false, wrapDetected: true };
    }
  }

  // Counter reset (interface reset or reboot)
  return { bps: 0, resetDetected: true, wrapDetected: false };
}

export function formatBandwidthBps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 bps';
  if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1_000) return `${(bps / 1_000).toFixed(1)} Kbps`;
  return `${Math.round(bps)} bps`;
}
