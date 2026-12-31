# Fluxa Usage Tutorial & Visual Walkthrough

This tutorial walks through Fluxa's core features, role-based access model, release lifecycle, service catalog, visual workflow customization, and RBAC administration.

> You can follow along interactively on the live demo at **[https://fluxa.fogsea.top](https://fluxa.fogsea.top)** or on your own self-hosted instance.

---

## 1. Initial Setup Wizard (`DEMO=0`)

Fluxa supports two startup modes controlled by the `DEMO` environment variable:

- **`DEMO=1` (default)**: Starts in demo mode with pre-seeded accounts, systems, services, workflows, and releases.
- **`DEMO=0`**: Starts with a clean database (built-in roles and default workflows only) and launches the **7-step Initial Setup Wizard** on first visit. Once completed, Fluxa persists a `setupCompleted` marker in the database so subsequent restarts open the normal email/password login screen instead of re-running the wizard.

The full-width Setup Wizard guides you through:

1. **Admin**: Create the first global `admin` account with a display name, email, and login password (with confirmation and visibility toggle).
2. **Members**: Add team members and assign their initial roles (`tech_leader`, `qa`, `developer`, etc.).
3. **Environments**: Define runtime environments (`k8s` or `vm`) with a `Key` and `Name` that Fluxa can pass to external CD platforms such as Jenkins or ArgoCD. Approval gates are configured inside workflows.
4. **Notify Groups**: Configure notification channels (`slack`, `lark`, `dingtalk`, `wecom`, `teams`, `discord`, `telegram`, `webhook`, `email`, `pagerduty`) and verify delivery with the **Test Notification** button.
5. **Systems**: Create projects (with `staging` and `prod` enabled automatically), link a Notify Group, and assign member roles per system using the labeled **System / Member / Role** form.
6. **Services**: Register services and their Git repositories under each system.
7. **Finish**: Review your setup summary. Fluxa reminds you to maintain version tags—either manually under **Service Catalog → Services → Tags** or automatically via CI API tokens—and routes you to **Service Catalog** (or **Releases**) when you finish.

---

## 2. Role-Based Personas & Navigation

Fluxa adapts its navigation menu and permitted ticket transitions to the signed-in user's permissions. In demo mode (`DEMO=1`), use the **Persona** selector in the top-right header to switch roles; in production mode (`DEMO=0`), sign in with your email and password:

| Persona | Role | Visible Pages | Typical Responsibilities |
| --- | --- | --- | --- |
| **Alice (Admin)** | `admin` | `Releases`, `Release Calendar`, `Statistics`, `Service Catalog`, `Workflows`, `Audit & RBAC` | Configure workflows, release calendar rules, conflict rules, CI tokens, and RBAC roles; emergency `force_deploy` bypass |
| **Bob (Tech Leader)** | `tech_leader` | `Releases`, `Release Calendar`, `Statistics`, `Service Catalog` | Maintain systems and services, approve production rollouts, and execute rollbacks |
| **Dana (QA)** | `qa` | `Releases`, `Release Calendar` | Verify staging deployments and approve/reject `QA Review` gates (cannot create releases) |
| **Carol (Developer)** | `developer` | `Releases`, `Release Calendar` | Open release tickets, deploy to staging, and terminate own tickets if needed |

- The **Releases** list is the landing page for every role, with a live **Release Window** banner above the table showing whether production releases are currently open or closed and the nearest available window.
- Click **`☰ Hide Menu` / `☰ Menu`** in the top-left header to collapse or expand the navigation sidebar at any time.

![Releases Overview](./assets/screenshots/releases.png)

---

## 3. Multi-Condition Filtering & CSV Export

When investigating an incident or auditing historical rollouts, click **Filter** in the Releases toolbar to open the multi-condition filter dialog:

1. Combine any subset of criteria:
   - **Keyword** (matches release key, title, or change description)
   - **Status**, **System**, **Service**, **Workflow**, and **Deployed Environment**
   - **Reporter** and **Assignee** (by display name or email)
   - **Time Range**: preset windows (`Last 1 hour`, `Last 24 hours`, `Last 7 days`, `Last 30 days`) or **Custom range** (which reveals **From** and **To** date-time pickers directly underneath)
2. Click **Apply Filters**. Active criteria appear as removable chips above the table.
3. Once at least one filter is active, **Clear Filters** and **Export CSV** buttons appear in the toolbar so you can download the exact filtered record set.

![Multi-Condition Filter Modal](./assets/screenshots/release-filter.png)

---

## 4. Creating a Release

Click **`+ Create Release`** from the Releases toolbar to open the creation page, then select a workflow:

### A. Multi-Service Version Release (`Golden Path Release`)

1. Enter a descriptive **Title**.
2. Choose the target **System** (for example, `Payments Platform (PAY)`).
3. Pick up to 6 services and versions using the two-column cascading **`Service → Version`** selectors.
4. Optionally add comma-separated **`CC To`** recipients and fill in **Change Details**.
5. Submit the ticket. Fluxa validates that no service is listed more than once before creating the release in `draft` status.

![Create Release with Cascading Service & Version Picker](./assets/screenshots/create-release.png)

### B. Single-Service Environment Variable Release (`Environment Variables Release`)

1. Select **Environment Variables Release** in the Workflow selector.
2. Pick one target **Service** and **Version**.
3. Inspect resolved variables across **Staging** and **Production**, and perform **Create**, **Update**, or **Delete** operations (at least one variable change is required to submit).
4. When the ticket transitions through staging and production deployment stages, Fluxa applies the scoped variable changes and deploys the selected service version synchronously.

---

## 5. Ticket Transitions, Conflict Checks & Traceability

Click any row in the Releases list to open its **Release Detail** page:

1. **Jira-Style Operations Menu**: The blue **Operations** button in the top-right panel displays the current status. Clicking it lists only the transitions permitted for your role (each showing `→ TARGET_STATUS`), and selecting a transition runs it immediately:
   - Clicking **Start** from `draft` moves the ticket into **`conflict_check`**, running pre-release conflict detection. If no conflicts exist, Fluxa automatically advances into **`staging_deploying`**, executes the staging deployment, and transitions to **`qa_review`** (or **`failed`** on error).
   - If a conflict is detected (such as a version downgrade or an earlier pending release touching the same service), the ticket moves to **`conflict`** and displays detailed conflict reasons.
   - From `approved`, triggering **Deploy Prod** (`deploy`) moves the ticket into **`window_check`** to evaluate the **Release Calendar**. If the current time is inside an allowed window, Fluxa automatically advances into **`deploying`** and executes the production deployment. If outside the window, the ticket transitions to **`window_blocked`**, showing the reason and the next available release window.
   - From **`window_blocked`**, authorized users can run **Retry Window Check** (`retry_window_check`) once inside an allowed window, or an **`admin`** can trigger **Emergency Deploy Prod** (`force_deploy`) to deploy immediately in urgent situations.
   - From `qa_review` or `failed`, authorized users can trigger **Retry Staging Deploy** (`retry_staging`).
   - A ticket's **Reporter** can transition the ticket to **`terminated`** from any non-terminal state.
2. **Version & Variable Diffs**: Review side-by-side **Staging** and **Production** `prev → target` versions and masked secret changes (`********`).
3. **Deployment Runs & Activity Log**: Check **Deployment Runs** (showing `Executed At`, environment, version, status, `Duration`, **Logs**, and **Snapshot**) or switch to the **Activity Log** tab for a chronological audit trail of every modification since ticket creation.

![Release Detail & Operations Menu](./assets/screenshots/release-detail.png)

---

## 6. Release Statistics

Users with `admin` or `tech_leader` access can open **Statistics** to track delivery health:

- Toggle between **Last 7 Days** and **Last 30 Days** bar charts comparing **Total**, **Released**, and **Failed / Rolled Back** tickets per day.
- Monitor live summary counters across systems, services, pending QA gates, pending production approvals, total deployments, and audit events.

![Release Statistics](./assets/screenshots/statistics.png)

---

## 7. Service Catalog

Available to `admin` and `tech_leader`, **Service Catalog** separates infrastructure metadata into four sub-tabs with full CRUD modals:

- **Systems**: Search systems by code, name, description, or owner; click **`+ Add System`** to create a project and link it to a Notify Group, or click a system's **`N services`** button to jump straight to its services.
- **Services & Git Repositories**: Filter by system dropdown or search by service/repository keyword, inspect live active versions per environment, click **Tags** to add/delete version tags manually (and copy the ready-to-use CI `curl` snippet), or click **`+ Add Service`**.
- **Environments**: Register Kubernetes (`k8s`) and Virtual Machine (`vm`) environment keys and names via **`+ Add Environment`** for passing to external CD platforms (such as Jenkins or ArgoCD).
- **Notify Groups**: Manage notification groups across 10 channels (`slack`, `lark`, `dingtalk`, `wecom`, `teams`, `discord`, `telegram`, `webhook`, `email`, `pagerduty`) with **Test Notification** verification.

![Service Catalog — Services & Git Repositories](./assets/screenshots/service-catalog.png)

---

## 8. Customizing Workflows (Admin)

Administrators can tailor release pipelines under **Workflows**:

1. Use the top **Workflow** dropdown to switch between workflows (defaults to the first workflow).
2. Drag nodes directly on the canvas or click **Auto Layout** to arrange the flowchart top-to-bottom.
3. Click any **status node** (such as `DEPLOY STAGING`) to edit its name, category, and **`On-Enter Actions`** JSON array (for example, `[{"type": "deploy", "env": "staging"}]`).
4. Click any **transition label** to edit source/target statuses, required permission, zero-`eval` **Guard Rule** JSON, and transition **`Actions`** JSON array.
5. Click **Conflict Rules** to toggle built-in conflict checks or edit the conflict configuration JSON directly.

![Visual Top-Down Workflow Editor](./assets/screenshots/workflow-editor.png)

---

## 9. RBAC Roles, Permissions & CI API Tokens (Admin)

Under **Audit & RBAC**, administrators manage access control and CI automation tokens:

- **RBAC Roles & Permissions**: Click **`+ Create Role`** to open a modal and define a role's **Name**, **Scope** (`system` or `global`), **Description**, and comma-separated **Permissions** (such as `release:create, release:qa_approve, service:deploy`). Edit or delete custom roles anytime (built-in roles are protected from deletion).
- **CI API Tokens**: Generate dedicated `flx_ci_...` tokens (displayed once upon creation) for GitLab CI, GitHub Actions, or Jenkins to report new service tags automatically via `POST /api/services/:slug/tags` with the `X-Fluxa-CI-Token` header, and revoke tokens at any time.

![RBAC Roles & Permissions](./assets/screenshots/rbac-roles.png)

---

## 10. Release Calendar & Production Release Window

Open **Release Calendar** (`/calendar`) from the navigation menu (or click **View Release Calendar** in the banner above the **Releases** list) to view and manage allowed production deployment windows:

- **Live Window Banner**: Displays whether the production release window is currently **Open** (green) or **Closed** (red), the current time in the configured timezone, and either the current window end time or the next available release window start time.
- **Annual Calendar View**: A full 12-month grid where **green** indicates an allowed release day, **red** indicates a blocked day, a small dark dot marks manual per-day overrides, and a blue outline highlights today. Use **`← Year`**, **`Today`**, and **`Year →`** to browse years.
- **Manual Per-Day Overrides** *(requires `workflow:write`)*: Click any date to set it to:
  - **Allow (working hours)**: Opens that specific date only during the configured working hours (e.g., `09:00–18:00`).
  - **Block (full day)**: Blocks all non-emergency production releases for the entire day.
  - **Reset to Default**: Clears the manual override and falls back to the weekday schedule.
- **Release Window Rules** *(located below the calendar; requires `workflow:write` to edit)*:
  - Defaults to **Monday–Friday, `09:00–18:00`, `UTC`**.
  - Customize the **IANA Timezone**, **Window Start / End** (`HH:mm`), and **Allowed Days**, then click **Save Rules**. All rules and overrides are persisted in the database.
- **Emergency Bypass (`force_deploy`)**: When a release is stopped in `window_blocked`, normal users wait for the next allowed window and run **Retry Window Check** (`retry_window_check`). For urgent production incidents, an **`admin`** can trigger **Emergency Deploy Prod** (`force_deploy`) directly from `window_blocked`.
