# App information architecture

## Core product loop

RegAnchor is where an organisation puts **every AI system and agent under control**.

```
Workspace (org)
  ├── Getting started
  ├── Registry (inventory of assets)
  ├── Connect (MCP / IDE + configured integrations)
  └── Governance (Frameworks, Policies → Rules, Controls)

Asset (project)
  ├── Home (setup cards + Connect strip)
  ├── Govern   (catalog, risk, rules, controls, audit)
  ├── Build    (integrate → tests → version)
  └── Operate  (integrate → live tests → alerts)
```

Primary loop:

1. **Register** an asset in the Registry
2. Open **Asset Home** and choose a path
3. **Govern** set the bar (identity, risk, frameworks/rules, controls)
4. **Build** prove before production (integrate, tests, version) *or*
5. **Operate** prove in production (connect runtime, live tests, alerts)
6. **Connect** feeds developers and agents with MCP and integration credentials

Two starts are intentional: pre-prod clients enter Build; live systems enter Operate. Lifecycle hints the door; it is not one funnel.

Rules describe desired behaviour and are testable. Controls are safeguards that manage risk. Tests (Build and Operate) assert Rules — they are not a paste of the controls list.

## Route map

| Route | Surface |
|---|---|
| `/setup` | Workspace Getting started |
| `/registry` | Asset inventory |
| `/registry/:id` | Asset Home (default) |
| `/registry/:id?module=govern&tab=…` | Govern (overview, assessment, controls, audit) |
| `/registry/:id?module=build&substep=…` | Build (integrate, tests, version) |
| `/registry/:id?module=operate&substep=…` | Operate (connect, tests, alerts) |
| `/integrations` | Org Connect |
| `/frameworks`, `/policies`, `/controls` | Org governance |

Legacy `?tab=connection` redirects to Operate connect.

## Navigation priority

1. Registry
2. Getting started
3. Connect
4. Frameworks / Policies / Controls
5. Monitoring / Alerts
6. Workspace (Home, org, settings)

## Still in portal

Policy e-sign flows and some assessment write paths may still deep-link to legacy portal until fully migrated.
