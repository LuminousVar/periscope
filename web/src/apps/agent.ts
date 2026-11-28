// The Agent window. Phase 3 (runtime-only agent injection) is not built yet; this window carries
// the seat-hygiene warning and says what the injection will and will not do.
import type { WindowManager } from "../desktop/wm";
import { icons } from "../desktop/icons";

export function createAgent(wm: WindowManager) {
  const win = wm.create({ id: "agent", title: "EDR Agent", icon: icons.agent, width: 560, height: 500, minWidth: 340, minHeight: 280 });
  win.body.innerHTML = `
    <div class="pane">
      <div class="callout callout-warn" role="note">
        <span class="callout-icon" aria-hidden="true">${icons.warn}</span>
        <div>
          <strong>Every reload is a new machine.</strong>
          Each session starts from the same snapshot with a fresh machine-id and hostname. An agent
          installed here registers a new host in your console every time. Use a lab tenant only,
          and decommission hosts you are done with.
        </div>
      </div>
      <h3>Agent install (Phase 3, not available yet)</h3>
      <p>The plan, so nothing secret ever reaches the published site:</p>
      <ul>
        <li>You pick the vendor package from your own disk and paste the site token or CID here.</li>
        <li>The bytes stay in this tab's memory and reach the guest through the VM's file share,
          into a tmpfs that is deleted after the install.</li>
        <li>The guest installs it with the vendor's own documented commands. Vendor binaries are never
          modified; if an agent refuses to run here, the reason is recorded, not worked around.</li>
        <li>Reaching the vendor cloud needs your own relay (WebSocket, authenticated, egress limited
          to the vendor's endpoints), set in Settings.</li>
      </ul>
      <div class="row">
        <button class="btn" disabled>Choose package…</button>
        <button class="btn" disabled>Install</button>
      </div>
    </div>`;
  return win;
}
