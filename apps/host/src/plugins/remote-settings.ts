import type { PluginPagePoll } from '@cindy/device-link';
import { MobilePluginPages } from '../../../desktop/src/main/cindy-brain/mobilePageService.js';
import { listMobilePageFiles, readMobilePageChunk } from '../../../desktop/src/main/cindy-brain/mobilePageAssets.js';
import { capturePluginOauthPeer } from '../../../desktop/src/main/plugin-oauth/runtime.js';
import type { createMainI18n } from '../../../desktop/src/main/i18n.js';
import { ghostInstallApprovalToken } from '../../../desktop/src/shared/ghost.js';
import type { createHostPluginRuntime } from './runtime.js';

export function createHostRemoteSettings(
  runtime: Awaited<ReturnType<typeof createHostPluginRuntime>>,
  capture: (peer: string) => () => boolean,
  translate: ReturnType<typeof createMainI18n>['t'],
) {
  const transport = runtime.remoteSettings;
  if (!transport) return;
  const unsupported = async (): Promise<never> => { throw new Error('PLUGIN_PAGE_UNAVAILABLE'); };
  return new MobilePluginPages({
    translate,
    list: () => runtime.availableGhostsReadOnly().filter(g => g.enabled && g.approval.state === 'approved'),
    revision: ghost => JSON.stringify([ghost.manifest.version, ghostInstallApprovalToken(ghost.approval)]),
    captureOwner: () => runtime.current,
    captureController(peer) {
      const current = capture(peer);
      const check = capturePluginOauthPeer(peer);
      return () => { try { check(); return current(); } catch { return false; } };
    },
    unread: () => null,
    clearUnread() {},
    setEnabled: unsupported,
    fetch: unsupported,
    bundle: listMobilePageFiles,
    asset: readMobilePageChunk,
    settingsFetch: transport.fetch,
    async connect(ghost, pageId, channels) {
      await transport.relay(ghost, { op: 'connect', pageId, channels });
    },
    async post(ghost, pageId, channel, data, sourceId) {
      await transport.relay(ghost, { op: 'post', pageId, channel, data, sourceId });
    },
    async poll(ghost, pageId, after) {
      return await transport.relay(ghost, { op: 'poll', pageId, after }) as PluginPagePoll['events'];
    },
    async disconnect(id, pageId) {
      const ghost = runtime.getGhost(id);
      if (ghost) await transport.relay(ghost, { op: 'disconnect', pageId });
    },
  });
}
