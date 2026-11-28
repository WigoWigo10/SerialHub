export const captureModeLabels = {
  metrics: "capture_mode_metrics",
  mqtt: "capture_mode_mqtt",
  hybrid: "capture_mode_hybrid",
} as const;

export type CaptureMode = keyof typeof captureModeLabels;

export interface CaptureInfo {
  id: string;
  path: string;
  mode: CaptureMode;
}

export interface CaptureSummary {
  info: CaptureInfo;
  duration_ms: number;
  counts: {
    serial_rx_chunks: number;
    mqtt_messages: number;
    serial_queue_drops: number;
    mqtt_queue_drops: number;
  };
  metrics_samples: number;
  correlation: {
    paired: number;
    serial_only: number;
    mqtt_only: number;
    missing_in_both_inside_observed_ranges: number;
    serial_capture_gaps: number;
    identity_limit_reached: boolean;
    median_mqtt_minus_serial_us: number | null;
    p95_mqtt_minus_serial_us: number | null;
  } | null;
}
