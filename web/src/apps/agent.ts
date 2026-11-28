// EDR Agent. The install itself is Phase 3; this window shows its three inputs (disabled for now),
// where the network stands, and the one warning that matters: each reload is a new host.
import type { WindowManager } from "../desktop/wm";
import { icons } from "../desktop/icons";

export type AgentNav = { openSettings(section: "network"): void; openDoc(slug: string, anchor?: string): void };

export function createAgent(wm: WindowManager, nav: AgentNav, relayHost: string) {
  const win = wm.create({ id: "agent", title: "EDR Agent", icon: icons.agent, width: 560, height: 500, minWidth: 400, minHeight: 360 });
  win.body.innerHTML = `
    <div class="pane agent">
      <div class="agent-head">
        <span class="agent-shield" aria-hidden="true">${icons.agent}</span>
        <div>
          <div class="agent-title">No agent installed</div>
          <div class="muted">SentinelOne or CrowdStrike Falcon, from your lab tenant</div>
        </div>
        <span class="tag">Phase 3</span>
      </div>

      <ol class="steps">
        <li class="step">
          <span class="step-n">1</span>
          <div class="item-text">
            <div class="item-title">Package</div>
            <div class="item-sub">The vendor's .deb or .rpm. It is read in this tab and never uploaded anywhere.</div>
          </div>
          <button class="btn" disabled><span class="btn-icon-inline" aria-hidden="true">${icons.upload}</span>Choose</button>
        </li>
        <li class="step">
          <span class="step-n">2</span>
          <div class="item-text">
            <div class="item-title">Site token or CID</div>
            <div class="item-sub">Goes to a tmpfs in the guest and is deleted after the install.</div>
          </div>
          <input class="token" type="password" placeholder="Not yet" disabled aria-label="Site token or CID" />
        </li>
        <li class="step">
          <span class="step-n">3</span>
          <div class="item-text">
            <div class="item-title">Network</div>
            <div class="item-sub">${relayHost ? `Relay ${relayHost}` : "Offline. The agent needs a relay to reach its cloud."}</div>
          </div>
          <button class="btn" data-act="net">${relayHost ? "Change" : "Set relay"}</button>
        </li>
      </ol>

      <p class="note"><span class="note-icon" aria-hidden="true">${icons.warn}</span>
        Every reload is a new machine, so every install is a new host in your console. Use a lab tenant and decommission what you no longer need.</p>

      <div class="agent-foot">
        <button class="link" data-act="doc">How the install will work</button>
        <button class="btn btn-primary" disabled>Install</button>
      </div>
    </div>`;
  win.body.addEventListener("click", (ev) => {
    const act = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "net") nav.openSettings("network");
    if (act === "doc") nav.openDoc("guide", "edr-agent");
  });
  return win;
}
