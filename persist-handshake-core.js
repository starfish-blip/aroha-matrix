const AROHA_CORE_KEY = 'aroha_core';
const MAX_CORE_CHARS = 6000;

function readArohaCore() {
  try {
    const raw = localStorage.getItem(AROHA_CORE_KEY);
    if (!raw) return { tier3_starmap_nodes: [], notes: '' };
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? { tier3_starmap_nodes: [], notes: '', ...parsed }
      : { tier3_starmap_nodes: [], notes: String(raw) };
  } catch {
    return { tier3_starmap_nodes: [], notes: '' };
  }
}

export function handleAcceptToArohaCore(acceptedNode) {
  if (!acceptedNode || !acceptedNode.id) {
    console.warn('[AROHA CORE] Missing node payload on Accept.');
    return false;
  }

  const core = readArohaCore();
  core.tier3_starmap_nodes.push({
    node_id: acceptedNode.id,
    payload: acceptedNode.payload ?? acceptedNode,
    elevation_status: 'TIER_3_ELEVATED_TRUTH',
    committed_at: new Date().toISOString()
  });

  let serialized = JSON.stringify(core);
  while (serialized.length > MAX_CORE_CHARS && core.tier3_starmap_nodes.length > 1) {
    core.tier3_starmap_nodes.shift();
    serialized = JSON.stringify(core);
  }

  localStorage.setItem(AROHA_CORE_KEY, serialized);
  window.dispatchEvent(new CustomEvent('aroha:tier3-persisted', { detail: acceptedNode }));
  console.log(`[ZONE 3] Committed ${acceptedNode.id} to aroha_core (${serialized.length} chars).`);
  return true;
}
