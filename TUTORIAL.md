# Fluxa Usage Tutorial & Visual Walkthrough

This tutorial walks through Fluxa's core features, role-based access model, release lifecycle, service catalog, visual workflow customization, and RBAC administration.

> You can follow along interactively on the live demo at **[https://fluxa.fogsea.top](https://fluxa.fogsea.top)** or on your own self-hosted instance.

---

## 1. Role-Based Personas & Navigation

Fluxa adapts its navigation menu and permitted ticket transitions to the signed-in user's permissions. In demo mode, use the **Persona** selector in the top-right header to switch roles:

| Persona | Role | Visible Pages | Typical Responsibilities |
| --- | --- | --- | --- |
| **Alice (Admin)** | `admin` | `Releases`, `Statistics`, `Service Catalog`, `Workflows`, `Audit & RBAC` | Configure workflows, conflict rules, and RBAC roles; full operational access |
| **Bob (Tech Leader)** | `tech_leader` | `Releases`, `Statistics`, `Service Catalog` | Maintain systems and services, approve production rollouts, and execute rollbacks |
| **Dana (QA)** | `qa` | `Releases` | Verify staging deployments and approve/reject `QA Review` gates (cannot create releases) |
| **Carol (Developer)** | `developer` | `Releases` *(sidebar hidden automatically)* | Open release tickets, deploy to staging, and terminate own tickets if needed |

- The **Releases** list is the landing page for every role.
- For roles with multiple pages, click **`☰ Hide Menu` / `☰ Menu`** in the top-left header to collapse or expand the navigation sidebar at any time.

![Releases Overview](./assets/screenshots/releases.png)

---

## 2. Multi-Condition Filtering & CSV Export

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

## 3. Creating a Release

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

## 4. Ticket Transitions, Conflict Checks & Traceability

Click any row in the Releases list to open its **Release Detail** page:

1. **Jira-Style Operations Menu**: The blue **Operations** button in the top-right panel displays the current status. Clicking it lists only the transitions permitted for your role (each showing `→ TARGET_STATUS`), and selecting a transition runs it immediately:
   - Clicking **Start** from `draft` moves the ticket into **`conflict_check`**, running pre-release conflict detection. If no conflicts exist, Fluxa automatically advances into **`staging_deploying`**, executes the staging deployment, and transitions to **`qa_review`** (or **`failed`** on error).
   - If a conflict is detected (such as a version downgrade or an earlier pending release touching the same service), the ticket moves to **`conflict`** and displays detailed conflict reasons.
   - From `qa_review` or `failed`, authorized users can trigger **Retry Staging Deploy** (`retry_staging`).
   - A ticket's **Reporter** can transition the ticket to **`terminated`** from any non-terminal state.
2. **Version & Variable Diffs**: Review side-by-side **Staging** and **Production** `prev → target` versions and masked secret changes (`********`).
3. **Deployment Runs & Activity Log**: Check **Deployment Runs** (showing `Executed At`, environment, version, status, `Duration`, **Logs**, and **Snapshot**) or switch to the **Activity Log** tab for a chronological audit trail of every modification since ticket creation.

![Release Detail & Operations Menu](./assets/screenshots/release-detail.png)

---

## 5. Release Statistics

Users with `admin` or `tech_leader` access can open **Statistics** to track delivery health:

- Toggle between **Last 7 Days** and **Last 30 Days** bar charts comparing **Total**, **Released**, and **Failed / Rolled Back** tickets per day.
- Monitor live summary counters across systems, services, pending QA gates, pending production approvals, total deployments, and audit events.

![Release Statistics](./assets/screenshots/statistics.png)

---

## 6. Service Catalog

Available to `admin` and `tech_leader`, **Service Catalog** separates infrastructure metadata into three sub-tabs with modal-based creation forms:

- **Systems**: Search systems by code, name, description, or owner; click **`+ Add System`** to create a project in a modal, or click a system's **`N services`** button to jump straight to its services.
- **Services & Git Repositories**: Filter by system dropdown or search by service/repository keyword, inspect live active versions per environment, click **List Tags** to view Git tags in a modal, or click **`+ Add Service`**.
- **Environments**: Register Kubernetes (`k8s`) and Virtual Machine (`vm`) targets and approval policies via **`+ Add Environment`**.

![Service Catalog — Services & Git Repositories](./assets/screenshots/service-catalog.png)

---

## 7. Customizing Workflows (Admin)

Administrators can tailor release pipelines under **Workflows**:

1. Use the top **Workflow** dropdown to switch between workflows (defaults to the first workflow).
2. Drag nodes directly on the canvas or click **Auto Layout** to arrange the flowchart top-to-bottom.
3. Click any **status node** (such as `DEPLOY STAGING`) to edit its name, category, and **`On-Enter Actions`** JSON array (for example, `[{"type": "deploy", "env": "staging"}]`).
4. Click any **transition label** to edit source/target statuses, required permission, zero-`eval` **Guard Rule** JSON, and transition **`Actions`** JSON array.
5. Click **Conflict Rules** to toggle built-in conflict checks or edit the conflict configuration JSON directly.

![Visual Top-Down Workflow Editor](./assets/screenshots/workflow-editor.png)

---

## 8. RBAC Roles & Permissions (Admin)

Under **Audit & RBAC**, administrators manage global and system-scoped roles:

- Click **`+ Create Role`** to open a modal and define a role's **Name**, **Scope** (`system` or `global`), **Description**, and comma-separated **Permissions** (such as `release:create, release:qa_approve, service:deploy`).
- Click **Edit** on any role to update its permissions, or **Delete** custom roles that are no longer assigned to system members (built-in roles are protected from deletion).

![RBAC Roles & Permissions](./assets/screenshots/rbac-roles.png)
