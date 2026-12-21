(function () {
  'use strict';

  const STATE_CHANNEL_NAME = 'aroha-living-state';
  const MESH_CHANNEL_NAME = 'aroha-v35-mesh';
  const API_ENDPOINT = '/api/living-state';
  const DEBOUNCE_MS = 250;

  let debounceTimer = null;
  let pendingPatch = {};
  let relaySocket = null;
  let reconnectDelayMs = 1500;

  const stateChannel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(STATE_CHANNEL_NAME)
    : null;

  const meshChannel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(MESH_CHANNEL_NAME)
    : null;

  function emitVerdictEvent(detail) {
    window.dispatchEvent(
      new CustomEvent('aroha:living-state-verdict', { detail })
    );
    if (stateChannel) {
      stateChannel.postMessage({
        type: 'LIVING_STATE_VERDICT',
        detail,
        timestampMs: Date.now(),
      });
    }
  }

  function mergePatch(patch) {
    if (patch.acoustic) {
      pendingPatch.acoustic = Object.assign(
        {},
        pendingPatch.acoustic || {},
        patch.acoustic
      );
    }
    if (patch.maramataka) {
      pendingPatch.maramataka = Object.assign(
        {},
        pendingPatch.maramataka || {},
        patch.maramataka
      );
    }
    if (Array.isArray(patch.meshNodes)) {
      pendingPatch.meshNodes = patch.meshNodes;
    }
    if (patch.actor) {
      pendingPatch.actor = patch.actor;
    }
    if (patch.reason) {
      pendingPatch.reason = patch.reason;
    }
  }

  async function flushLivingStateProposal() {
    const payload = Object.assign(
      {
        actor: 'chladni-live-client',
        reason: 'chladni-maramataka-telemetry',
        proposedAtMs: Date.now(),
      },
      pendingPatch
    );
    pendingPatch = {};

    if (relaySocket && relaySocket.readyState === WebSocket.OPEN) {
      try {
        relaySocket.send(
          JSON.stringify({
            channel: 'PRIORITY_4_LIVING_STATE',
            proposal: payload,
          })
        );
      } catch (err) {
        console.warn('[AROHA LivingState] WS relay send failed:', err);
      }
    }

    try {
      const response = await fetch(API_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (data && data.outcome) {
        emitVerdictEvent(data.outcome);
      }
    } catch (err) {
      console.warn('[AROHA LivingState] HTTP sync deferred:', err);
    }
  }

  function scheduleProposal(patch) {
    mergePatch(patch);
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      flushLivingStateProposal();
    }, DEBOUNCE_MS);
  }

  function connectRelayWebSocket() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = proto + '//' + window.location.host + '/ws';

    try {
      relaySocket = new WebSocket(wsUrl);
    } catch {
      return;
    }

    relaySocket.addEventListener('open', function () {
      reconnectDelayMs = 1500;
      scheduleProposal({
        actor: 'chladni-ws-bridge',
        reason: 'ws-node-heartbeat',
        meshNodes: [
          {
            nodeId: 'browser-chladni-client',
            transport: 'broadcast-channel',
            lastHeartbeatMs: Date.now(),
            latencyMs: 1,
          },
        ],
      });
    });

    relaySocket.addEventListener('message', function (event) {
      try {
        const msg = JSON.parse(event.data);
        if (msg && msg.type === 'MARAMATAKA_TICK' && msg.maramataka) {
          scheduleProposal({
            actor: 'maramataka-ws-feed',
            reason: 'maramataka-phase-update',
            maramataka: msg.maramataka,
          });
        } else if (msg && msg.type === 'LIVING_STATE_VERDICT' && msg.outcome) {
          emitVerdictEvent(msg.outcome);
        }
      } catch {
        // Ignore non-JSON frames on shared relay socket
      }
    });

    relaySocket.addEventListener('close', function () {
      setTimeout(connectRelayWebSocket, reconnectDelayMs);
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15000);
    });
  }

  function handleChannelMessage(event) {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') {
      return;
    }
    if (msg.type === 'CHLADNI_PARAMS_UPDATE' && msg.acoustic) {
      scheduleProposal({
        actor: 'chladni-webgl2-engine',
        reason: 'chladni-standing-wave-shift',
        acoustic: msg.acoustic,
      });
    } else if (msg.type === 'MARAMATAKA_UPDATE' && msg.maramataka) {
      scheduleProposal({
        actor: 'maramataka-engine',
        reason: 'maramataka-lunar-sync',
        maramataka: msg.maramataka,
      });
    }
  }

  if (stateChannel) {
    stateChannel.addEventListener('message', handleChannelMessage);
  }
  if (meshChannel) {
    meshChannel.addEventListener('message', handleChannelMessage);
  }

  window.ArohaLivingStateBridge = {
    publishAcoustic: function (acousticPatch, reason) {
      scheduleProposal({
        actor: 'chladni-live-ui',
        reason: reason || 'acoustic-parameter-update',
        acoustic: acousticPatch,
      });
    },
    publishMaramataka: function (maramatakaPatch, reason) {
      scheduleProposal({
        actor: 'maramataka-ui',
        reason: reason || 'maramataka-phase-update',
        maramataka: maramatakaPatch,
      });
    },
    syncNow: flushLivingStateProposal,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', connectRelayWebSocket);
  } else {
    connectRelayWebSocket();
  }
})();