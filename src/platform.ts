import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig } from 'homebridge';

import type { AfvalwijzerConfig } from './types.js';
import { AfvalwijzerAccessory } from './platformAccessory.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { fetchCollections } from './api/mijnafvalwijzer.js';

export class AfvalwijzerPlatform implements DynamicPlatformPlugin {
  private readonly accessories: Map<string, PlatformAccessory> = new Map();

  constructor(
    public readonly log: Logging,
    public readonly config: PlatformConfig,
    public readonly api: API,
  ) {
    this.api.on('didFinishLaunching', () => {
      this.discoverDevices().catch((err: unknown) => {
        this.log.error('Failed to discover devices:', err instanceof Error ? err.message : String(err));
      });
    });
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.log.info('Loading accessory from cache:', accessory.displayName);
    this.accessories.set(accessory.UUID, accessory);
  }

  private get pluginConfig(): AfvalwijzerConfig {
    return this.config as AfvalwijzerConfig;
  }

  private async discoverDevices(): Promise<void> {
    const { postalCode, houseNumber, suffix } = this.pluginConfig;

    if (!postalCode || !houseNumber) {
      this.log.error('Missing required config: postalCode and houseNumber are required. Plugin will not start.');
      return;
    }

    const normalizedPostal = postalCode.replace(/\s/g, '').toUpperCase();
    const uuidSeed = `${PLUGIN_NAME}:${normalizedPostal}:${houseNumber}:${suffix ?? ''}`;
    const uuid = this.api.hap.uuid.generate(uuidSeed);

    let collections;
    try {
      collections = await fetchCollections({ postalCode, houseNumber, suffix });
    } catch (err) {
      this.log.error('Initial fetch failed:', err instanceof Error ? err.message : String(err));
      // If there is a cached accessory, still reuse it so HomeKit doesn't lose the sensors.
      if (this.accessories.has(uuid)) {
        const cached = this.accessories.get(uuid)!;
        new AfvalwijzerAccessory(this, cached, []);
      }
      this.cleanupStaleAccessories([uuid]);
      return;
    }

    const existingAccessory = this.accessories.get(uuid);

    if (existingAccessory) {
      this.log.info('Restoring existing accessory from cache:', existingAccessory.displayName);
      existingAccessory.context.config = this.pluginConfig;
      this.api.updatePlatformAccessories([existingAccessory]);
      new AfvalwijzerAccessory(this, existingAccessory, collections);
    } else {
      const displayName = `Afvalwijzer ${normalizedPostal} ${houseNumber}${suffix ? suffix : ''}`;
      this.log.info('Registering new accessory:', displayName);
      const accessory = new this.api.platformAccessory(displayName, uuid);
      accessory.context.config = this.pluginConfig;
      new AfvalwijzerAccessory(this, accessory, collections);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.accessories.set(uuid, accessory);
    }

    this.cleanupStaleAccessories([uuid]);
  }

  private cleanupStaleAccessories(activeUUIDs: string[]): void {
    for (const [uuid, accessory] of this.accessories) {
      if (!activeUUIDs.includes(uuid)) {
        this.log.info('Removing stale accessory from cache:', accessory.displayName);
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.accessories.delete(uuid);
      }
    }
  }
}
