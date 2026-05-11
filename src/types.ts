import type { PlatformConfig } from 'homebridge';

export interface AfvalwijzerConfig extends PlatformConfig {
  postalCode: string;
  houseNumber: number;
  suffix?: string;
  pollIntervalHours?: number;
  /** Number of days before collection to set MotionDetected = true (0 = on the day itself). */
  triggerOffsetDays?: number;
}

export interface WasteCollection {
  type: string;
  date: string; // YYYY-MM-DD
}

export interface MijnAfvalwijzerDataItem {
  type: string;
  date: string;
}

export interface MijnAfvalwijzerResponse {
  ophaaldagen?: {
    data?: MijnAfvalwijzerDataItem[];
  };
  ophaaldagenNext?: {
    data?: MijnAfvalwijzerDataItem[];
  };
}
