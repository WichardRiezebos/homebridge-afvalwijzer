import type { PlatformAccessory, Service } from 'homebridge';

import type { AfvalwijzerPlatform } from './platform.js';
import type { AfvalwijzerConfig, WasteCollection } from './types.js';
import { fetchCollections } from './api/mijnafvalwijzer.js';
import { wasteLabel } from './wasteLabels.js';
import { DEFAULT_POLL_INTERVAL_HOURS, DEFAULT_TRIGGER_OFFSET_DAYS } from './settings.js';

// Dynamically read from package.json at module load time.
// Using a static fallback so the file stays portable.
const FIRMWARE_VERSION = '1.0.0';

export class AfvalwijzerAccessory {
  private readonly services: Map<string, Service> = new Map();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private midnightTimer: ReturnType<typeof setTimeout> | null = null;

  private get cfg(): AfvalwijzerConfig {
    return this.accessory.context.config as AfvalwijzerConfig;
  }

  private get pollIntervalMs(): number {
    const hours = this.cfg.pollIntervalHours ?? DEFAULT_POLL_INTERVAL_HOURS;
    return Math.max(1, hours) * 60 * 60 * 1000;
  }

  private get triggerOffsetDays(): number {
    return this.cfg.triggerOffsetDays ?? DEFAULT_TRIGGER_OFFSET_DAYS;
  }

  constructor(
    private readonly platform: AfvalwijzerPlatform,
    private readonly accessory: PlatformAccessory,
    initialCollections: WasteCollection[],
  ) {
    // Set accessory information
    const info = this.accessory.getService(this.platform.api.hap.Service.AccessoryInformation)
      ?? this.accessory.addService(this.platform.api.hap.Service.AccessoryInformation);

    const { postalCode, houseNumber, suffix } = this.cfg;
    info
      .setCharacteristic(this.platform.api.hap.Characteristic.Manufacturer, 'mijnafvalwijzer.nl')
      .setCharacteristic(this.platform.api.hap.Characteristic.Model, 'Afvalwijzer')
      .setCharacteristic(
        this.platform.api.hap.Characteristic.SerialNumber,
        `${postalCode.replace(/\s/g, '').toUpperCase()}-${houseNumber}${suffix ?? ''}`,
      )
      .setCharacteristic(this.platform.api.hap.Characteristic.FirmwareRevision, FIRMWARE_VERSION);

    this.applyCollections(initialCollections);
    this.schedulePeriodicRefresh();
    this.scheduleMidnightEvaluation();
  }

  /**
   * Returns today's local date as YYYY-MM-DD.
   */
  private localDateISO(): string {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  /**
   * Adds offsetDays to a YYYY-MM-DD date string and returns the result as YYYY-MM-DD.
   */
  private addDays(dateISO: string, days: number): string {
    const d = new Date(`${dateISO}T00:00:00`);
    d.setDate(d.getDate() + days);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  /**
   * Given a list of all upcoming collections, determines per fraction whether
   * MotionDetected should be true (i.e. today is within `triggerOffsetDays`
   * before the next collection for that fraction).
   */
  private applyCollections(collections: WasteCollection[]): void {
    const today = this.localDateISO();

    // Build a map: type → next collection date on or after today
    const nextByType = new Map<string, string>();
    for (const item of collections) {
      if (item.date < today) {
        continue;
      }
      const existing = nextByType.get(item.type);
      if (!existing || item.date < existing) {
        nextByType.set(item.type, item.date);
      }
    }

    const currentTypes = new Set(nextByType.keys());

    // Create or update a MotionSensor for each fraction
    for (const [type, nextDate] of nextByType) {
      const label = wasteLabel(type);
      const subtype = `waste-${type}`;

      const service =
        this.accessory.getService(label) ??
        this.accessory.addService(this.platform.api.hap.Service.MotionSensor, label, subtype);

      service.setCharacteristic(this.platform.api.hap.Characteristic.Name, label);

      // ConfiguredName is available in Homebridge 2 / HAP-nodejs ≥ 12
      if ('ConfiguredName' in this.platform.api.hap.Characteristic) {
        service.setCharacteristic(
          this.platform.api.hap.Characteristic.ConfiguredName,
          label,
        );
      }

      // Trigger offset: MotionDetected = true when today >= (collectionDate - offset)
      const triggerDate = this.addDays(nextDate, -this.triggerOffsetDays);
      const motionDetected = today >= triggerDate;

      service.updateCharacteristic(
        this.platform.api.hap.Characteristic.MotionDetected,
        motionDetected,
      );

      if (motionDetected) {
        this.platform.log.debug(`[${label}] Motion ON — collection on ${nextDate} (today: ${today})`);
      } else {
        this.platform.log.debug(`[${label}] Motion OFF — next collection: ${nextDate}`);
      }

      this.services.set(type, service);
    }

    // Remove services whose fraction is no longer returned by the API
    for (const [type, service] of this.services) {
      if (!currentTypes.has(type)) {
        this.platform.log.info(`Removing sensor for retired fraction: ${wasteLabel(type)}`);
        this.accessory.removeService(service);
        this.services.delete(type);
      }
    }
  }

  private schedulePeriodicRefresh(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
    }
    this.pollTimer = setInterval(() => {
      this.refresh().catch((err: unknown) => {
        this.platform.log.warn('Periodic refresh failed:', err instanceof Error ? err.message : String(err));
      });
    }, this.pollIntervalMs);
  }

  /**
   * Schedules a one-shot timer that fires just after local midnight, re-evaluates
   * all sensor states, and re-arms itself for the next midnight.
   */
  private scheduleMidnightEvaluation(): void {
    if (this.midnightTimer) {
      clearTimeout(this.midnightTimer);
    }

    const now = new Date();
    const nextMidnight = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      0,
      0,
      5, // 5 seconds past midnight to avoid edge cases
    );
    const msUntilMidnight = nextMidnight.getTime() - now.getTime();

    this.midnightTimer = setTimeout(() => {
      this.platform.log.debug('Midnight evaluation triggered');
      this.refresh().catch((err: unknown) => {
        this.platform.log.warn('Midnight refresh failed:', err instanceof Error ? err.message : String(err));
      });
      // Re-arm for the following midnight
      this.scheduleMidnightEvaluation();
    }, msUntilMidnight);
  }

  private async refresh(): Promise<void> {
    this.platform.log.debug('Refreshing waste collection data...');
    const { postalCode, houseNumber, suffix } = this.cfg;
    const collections = await fetchCollections({ postalCode, houseNumber, suffix });
    this.applyCollections(collections);
  }
}
