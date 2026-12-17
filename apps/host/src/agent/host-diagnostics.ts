import { DL_SESSION_HANDOFF_CHANNEL } from '@cindy/device-link';
import type { HostDiagnosticsToolCallbacks } from '@cindy/mcps';
import type { HostDiagnosticsLogOptions } from '../../../desktop/src/main/diagnostics/hostDiagnosticsCore.js';
import { createRemoteHostDiagnostics, type RemoteHostDiagnosticsClient } from '../../../desktop/src/main/mcp-integrations/hostDiagnosticsRemote.js';
import { getPluginHostToolCaller } from '../../../desktop/src/main/mcp-integrations/hostToolCaller.js';
import { throwIpcError } from '../../../desktop/src/main/utils/ipcValidate.js';
import type { createHostDeviceLink } from '../device-link.js';

type Context = Parameters<HostDiagnosticsToolCallbacks['readHostLogs']>[1];
type DiagnosticLink = Pick<ReturnType<typeof createHostDeviceLink>, 'captureRemoteAgentAccess' | 'invokeGuardedHostDiagnostics'>;

interface Ports {
  localDeviceId(): string | null | undefined;
  current(): boolean;
  captureCaller(sessionId: string): () => boolean;
  link(): DiagnosticLink | null | undefined;
  localPlugins(pluginId?: string): Promise<object>;
  localLogs(options: HostDiagnosticsLogOptions): Promise<object>;
}

export function createHostDiagnosticsTools(ports: Ports): HostDiagnosticsToolCallbacks {
  const denied = () => ({ ok: false, errorCode: 'NOT_AUTHORIZED', message: 'Host account or task is unavailable.' });

  async function read(context: Context, device: string | undefined, local: () => Promise<object>,
    field: 'plugins' | 'entries', remote: (client: RemoteHostDiagnosticsClient, peer: string) => Promise<Record<string, unknown>>) {
    if (!ports.current() || context.hostCaller || getPluginHostToolCaller()) return denied();
    const peer = device?.trim();
    if (!peer || peer === 'local' || peer === ports.localDeviceId()) {
      const result = await local();
      return ports.current() ? { ...result, scope: 'local' } : denied();
    }
    if (!context.sessionId) return denied();
    const caller = ports.captureCaller(context.sessionId);
    if (!caller()) return denied();
    const link = ports.link();
    const unavailable = () => ({ ok: false, scope: 'remote', deviceId: peer,
      errorCode: 'REMOTE_UNAVAILABLE', message: 'Remote diagnostics are unavailable.' });
    if (!link) return unavailable();
    const signal = AbortSignal.timeout(30_000);
    const client = createRemoteHostDiagnostics({
      captureAccess() {
        const access = link.captureRemoteAgentAccess(peer, true);
        return () => {
          if (!ports.current() || !caller() || ports.link() !== link)
            throwIpcError('PERMISSION_DENIED', 'Host account, task or link changed');
          access();
        };
      },
      invoke(target, channel, args, options) {
        if (target !== peer || channel !== DL_SESSION_HANDOFF_CHANNEL || !options?.preSend)
          throwIpcError('PERMISSION_DENIED', 'Unexpected remote diagnostics request');
        return link.invokeGuardedHostDiagnostics(peer, args, { signal, assertCurrent: options.preSend });
      },
    });
    const response = await remote(client, peer);
    if (!ports.current() || !caller()) return denied();
    if (ports.link() !== link || response.errorCode === 'REMOTE_UNAVAILABLE') return unavailable();
    if (response.ok === false) {
      const { errorCode, message } = response;
      return { ok: false, errorCode, message, scope: 'remote', deviceId: peer };
    }
    if (response.ok !== true || !Array.isArray(response[field]) || (field === 'entries' && response.redacted !== true))
      return unavailable();
    return response;
  }

  return {
    getPluginRuntimeStatus: ({ device, pluginId }, context) => read(context, device,
      () => ports.localPlugins(pluginId), 'plugins', (client, peer) => client.getPluginRuntimeStatus(peer, pluginId)),
    readHostLogs: ({ device, ...options }, context) => read(context, device,
      () => ports.localLogs(options), 'entries', (client, peer) => client.readHostLogs(peer, options)),
  };
}
