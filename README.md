# ProcuraOS

**Enterprise Procurement, Supplier Collaboration & Financial Control Platform**

ProcuraOS is a multi-tenant procurement operations platform built to connect purchasing demand, supplier sourcing, approvals, purchase orders, receiving, invoice controls, payment allocation, bank reconciliation and supplier contract governance in one auditable workspace.

It is designed for procurement teams, finance leaders, supplier relationship owners, operational approvers and internal auditors who need controlled purchasing workflows and traceable financial decisions.

> **Project status:** Active portfolio project. The capabilities below are identified from the current repository and its documentation. The dashboard gallery is illustrative UI artwork with synthetic values; it is not a set of live application screenshots. Production certification, external security review and deployment hardening are not claimed.

## Product value

- **Connected procure-to-pay workflows:** coordinate requisitions, supplier sourcing, purchase orders, receipts, invoices and payments.
- **Governed decisions:** use sequential approvals, finance gates, role permissions and step-up verification for sensitive actions.
- **Supplier collaboration:** manage onboarding, RFQs, one-time quote submission and quotation awards.
- **Financial integrity:** use integer minor units for money, explicit currencies, three-way invoice matching and payment allocation safeguards.
- **Traceability:** record business and authentication activity through audit events and preserve workflow history.
- **Tenant isolation:** resolve organization context from authenticated membership and enforce scope in server-side APIs.

## Illustrative dashboard gallery

The following twelve original interface concepts show how major ProcuraOS workspaces can be presented. They are intentionally arranged in a single column. All values, suppliers, statuses and charts are fictional demonstration data and do not represent live customer information or real operational metrics.

### 1. Executive Procurement Command Center

A cross-functional overview of purchasing demand, supplier exposure, approval queues and financial commitments—designed to help leaders identify where attention is needed.

<p align="center"><img src="docs/readme-dashboard/01-executive-command.svg" alt="Illustrative ProcuraOS executive procurement command center" width="100%" /></p>

### 2. Requisition & Approval Workflow

A guided view of purchase requests from draft through budget validation and sequential human approvals, keeping request ownership and decision progress visible.

<p align="center"><img src="docs/readme-dashboard/02-requisition-flow.svg" alt="Illustrative ProcuraOS requisition and approval workflow" width="100%" /></p>

### 3. Supplier Network & Onboarding

A supplier relationship workspace for qualification status, onboarding progress and supplier lifecycle signals, supporting a more structured supplier network.

<p align="center"><img src="docs/readme-dashboard/03-supplier-network.svg" alt="Illustrative ProcuraOS supplier network and onboarding dashboard" width="100%" /></p>

### 4. Strategic Sourcing & RFQ

A sourcing operations view that organizes requests for quotation, supplier responses and award progress to make sourcing events easier to coordinate.

<p align="center"><img src="docs/readme-dashboard/04-sourcing-rfq.svg" alt="Illustrative ProcuraOS strategic sourcing and RFQ dashboard" width="100%" /></p>

### 5. Quotation Evaluation

A commercial evaluation workspace for comparing supplier offers and documenting quotation decisions before purchase order creation.

<p align="center"><img src="docs/readme-dashboard/05-quotation-analysis.svg" alt="Illustrative ProcuraOS quotation evaluation dashboard" width="100%" /></p>

### 6. Purchase Order Control Tower

A purchase order oversight view for finance approvals, issuance, revisions and commitments created from awarded supplier quotations.

<p align="center"><img src="docs/readme-dashboard/06-purchase-order-hub.svg" alt="Illustrative ProcuraOS purchase order control tower" width="100%" /></p>

### 7. Goods Receiving & PO Reconciliation

A receiving workspace that highlights partial and complete receipts, quantity exceptions and purchase-order balance controls.

<p align="center"><img src="docs/readme-dashboard/07-goods-receiving.svg" alt="Illustrative ProcuraOS goods receiving dashboard" width="100%" /></p>

### 8. Invoice & Three-Way Match

A finance review surface connecting supplier invoices with purchase orders and goods receipts, helping teams identify match exceptions before approval.

<p align="center"><img src="docs/readme-dashboard/08-invoice-control.svg" alt="Illustrative ProcuraOS invoice and three-way matching dashboard" width="100%" /></p>

### 9. Supplier Payment Operations

A payment operations view for scheduled payments, approval readiness, partial allocations and settlement history. Payment execution remains an external financial action.

<p align="center"><img src="docs/readme-dashboard/09-payment-operations.svg" alt="Illustrative ProcuraOS supplier payment operations dashboard" width="100%" /></p>

### 10. Bank Reconciliation & Cash Visibility

A reconciliation workspace for statement-line matching and payment reporting, with financial totals kept separated by currency.

<p align="center"><img src="docs/readme-dashboard/10-bank-reconciliation.svg" alt="Illustrative ProcuraOS bank reconciliation dashboard" width="100%" /></p>

### 11. Supplier Contract Governance

A contract lifecycle view for independent approval, effective-date activation, obligation tracking and expiry awareness.

<p align="center"><img src="docs/readme-dashboard/11-contract-governance.svg" alt="Illustrative ProcuraOS supplier contract governance dashboard" width="100%" /></p>

### 12. Organization, Access & Audit

An organization governance perspective for membership, invitations, privileged actions and recorded business activity across the tenant workspace.

<p align="center"><img src="docs/readme-dashboard/12-audit-governance.svg" alt="Illustrative ProcuraOS organization access and audit dashboard" width="100%" /></p>

> **Illustration disclaimer:** These are designed mockups, not captured product screenshots. Synthetic figures and entity names are included only to communicate the intended interface hierarchy. Actual application screens, available actions and data depend on the implemented release.

## Implemented capabilities

The following capabilities are marked complete in the repository's current milestone checklist and supporting documentation.

| Domain | Implemented capability |
|---|---|
| Platform foundation | TypeScript monorepo, React/Vite web app, Express API, MongoDB/Mongoose and CI workflow |
| Identity & tenancy | Registration, login, short-lived access tokens, refresh-token rotation/reuse detection, organization memberships and tenant-aware RBAC |
| Account security | Email verification and password recovery flows, TOTP MFA, recovery codes, session management and step-up verification |
| Organization administration | Invitations, membership management and audit events |
| Requisitions | Draft requests, budget checks and sequential approval workflow |
| Supplier sourcing | Supplier onboarding, RFQ issuance, one-time supplier quote portal, quotation evaluation and award |
| Purchase orders | PO generation from awarded quotations, finance approval, issuance and revisions |
| Goods receiving | Partial/final receipts, duplicate-line and over-receiving protections, concurrency safeguards and PO revision snapshots |
| Invoice controls | Supplier invoice submission, PO/receipt three-way matching and finance approval |
| Payments | Controlled payment scheduling, externally executed settlement recording, partial/final payment allocations and settlement history |
| Reconciliation | Tenant-scoped bank statement line registration, exact-match reconciliation and currency-separated payment reporting |
| Contract governance | Supplier contracts, independent finance approval, effective-date activation, obligation tracking and expiry intelligence |

### Important workflow boundaries

- Payment scheduling and settlement recording do not mean ProcuraOS directly moves money or integrates with a bank.
- Bank reconciliation currently supports manual statement-line registration and exact matching; CSV ingestion and bank integrations are roadmap items.
- Contract attachments, e-signature, automated renewal jobs and legal/ERP integrations are not included.
- AI-assisted procurement insights are planned; this README does not claim an operational AI decision engine.

## Architecture

ProcuraOS uses a **modular monolith**: one Express API organized around business capabilities, paired with a React web application. This keeps deployment and transactional boundaries manageable while preserving clear module ownership.

```text
ProcuraOS/
├── apps/
│   ├── api/                 # Express + TypeScript API
│   │   └── src/
│   │       ├── middleware/  # Authentication, authorization, validation
│   │       ├── models/      # Mongoose persistence models
│   │       ├── modules/     # Domain controllers, routes, services
│   │       ├── security/    # Tokens and permission policy
│   │       └── services/    # Shared infrastructure services
│   └── web/                 # React + TypeScript + Vite application
├── docs/                    # Architecture and workflow documentation
├── .github/workflows/       # CI validation
├── docker-compose.yml       # Local MongoDB service
├── .env.example             # Environment variable template
└── package.json             # npm workspaces and root scripts
```

### Request and authorization flow

1. Express receives the HTTP request.
2. Boundary validation parses untrusted input.
3. Authentication establishes the actor.
4. Authorization verifies active membership and permissions for the selected organization.
5. Domain services enforce business invariants.
6. Persistence methods store tenant-scoped records.
7. Audit events record important decisions.
8. Response DTOs are returned to the client.

Tenant-owned records carry an organization reference. Client-provided organization IDs are never sufficient authorization; the API resolves tenant context from verified identity and membership.

## Technology stack

| Area | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite, React Router, Lucide React |
| Backend | Node.js, Express 5, TypeScript |
| Database | MongoDB 7 (Docker Compose), Mongoose 8 |
| Validation | Zod |
| Authentication | bcryptjs, JWT, opaque refresh sessions, HTTP-only cookies, TOTP MFA |
| Security middleware | Helmet, CORS, express-rate-limit, trusted-origin checks |
| Email | Nodemailer |
| Logging | Pino, pino-http |
| Testing | Vitest, mongodb-memory-server |
| CI | GitHub Actions |
| Local infrastructure | Docker Compose, npm workspaces |

## Getting started

### Prerequisites

- Node.js **20.19+** or **22.12+**
- npm **10+**
- Docker with Docker Compose, or a MongoDB instance
- A MongoDB replica set or sharded cluster for flows that require multi-document transactions (including registration)

### 1. Clone and install

```bash
git clone https://github.com/matiur25580/ProcuraOS.git
cd ProcuraOS
npm install --legacy-peer-deps
```

### 2. Start MongoDB

```bash
docker compose up -d mongodb
```

The Compose file starts MongoDB 7 and persists database files in a named Docker volume. The local single-node container is useful for development; transaction-dependent workflows require a replica-set-capable MongoDB configuration.

### 3. Configure environment

Copy `.env.example` to `.env` at the repository root and set values for your environment.

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Runtime mode |
| `API_HOST`, `API_PORT` | API bind address and port |
| `API_PREFIX` | API route prefix (template: `/api/v1`) |
| `WEB_ORIGIN` | Exact trusted frontend origin |
| `MONGODB_URI` | MongoDB connection string |
| `JWT_ACCESS_SECRET` | Independent random JWT signing secret (at least 32 characters) |
| `MFA_ENCRYPTION_KEY` | Dedicated 32-byte key encoded as 64 hexadecimal characters |
| `ACCESS_TOKEN_TTL` | Access token lifetime (template: `15m`) |
| `REFRESH_TOKEN_TTL` | Refresh session lifetime (template: `7d`) |
| `VITE_API_BASE_URL` | Browser-facing API base URL |

Generate secrets rather than reusing the placeholders:

```bash
openssl rand -base64 48
openssl rand -hex 32
```

Use the first output for `JWT_ACCESS_SECRET` and the second for `MFA_ENCRYPTION_KEY`. Keep them separate. Never commit real secrets. In production, store them in a secrets manager and serve over HTTPS.

Email verification and password recovery require SMTP configuration in production: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `EMAIL_FROM`. See [authentication and tenancy](docs/authentication-and-tenancy.md) for details.

### 4. Run the application

```bash
npm run dev
```

The root script starts the API and web workspaces concurrently. The example environment uses API port `4000` and web origin `http://localhost:5173`; update the configuration consistently if you change either.

## Validation and quality checks

Run from the repository root:

```bash
npm run typecheck
npm run test
npm run build
npm run lint
npm run format:check
```

The GitHub Actions workflow runs dependency installation, a dependency audit summary, type checking, tests and production builds on pushes and pull requests targeting its configured branches. A workflow definition is not proof that a particular commit has passed; check the live [Actions history](https://github.com/matiur25580/ProcuraOS/actions) for current results.

The API test suite uses Vitest. Authentication integration coverage uses a disposable MongoDB replica set through `mongodb-memory-server`; the first run may download the MongoDB binary.

## Security and financial integrity

- Passwords are hashed with bcrypt.
- Access tokens are short-lived; refresh credentials are opaque, stored as hashes and rotated.
- Refresh-token reuse detection revokes the associated session family.
- Sensitive operations can require a fresh, short-lived step-up grant.
- MFA secrets are encrypted using a dedicated AES-256-GCM key; recovery codes are stored as hashes.
- Cookie-setting authentication endpoints validate the configured trusted frontend origin.
- Tenant scope is resolved from authenticated membership and enforced server-side.
- Money is represented in integer minor units with explicit currency codes; totals must not be combined across currencies.
- Human approvals remain required for consequential procurement and finance actions.

These controls are implementation features, not a claim of independent security certification. Production use still requires external security review, operational monitoring, secrets management, backup/restore validation, shared rate-limit storage for multi-instance deployments, and stronger audit retention/tamper-evidence controls.

## API and workflow documentation

Detailed workflow rules, endpoints, permissions, migration notes and limitations are maintained in the repository documentation:

- [Architecture notes](docs/architecture.md)
- [Authentication, authorization and tenant isolation](docs/authentication-and-tenancy.md)
- [Organization administration](docs/organization-administration.md)
- [Requisition and approval workflow](docs/requisition-approval-workflow.md)
- [Supplier onboarding and RFQ](docs/supplier-onboarding-rfq.md)
- [Purchase orders and goods receipts](docs/purchase-orders-goods-receipts.md)
- [Invoice management and three-way matching](docs/invoice-management-three-way-matching.md)
- [Payment reconciliation and financial reporting](docs/payment-reconciliation-financial-reporting.md)
- [Partial payments and allocations](docs/partial-payments-and-allocations.md)
- [Fees, split settlements and FX handling — design](docs/fees-split-settlements-fx-design.md)
- [Contract lifecycle management](docs/contract-lifecycle-management.md)

The API prefix is configurable through `API_PREFIX` (the example is `/api/v1`). Consult the linked module documentation for exact request schemas, route permissions and lifecycle rules rather than relying on assumed endpoint behavior.

## Roadmap

| Capability | Status |
|---|---|
| Platform foundation, identity, tenancy and organization administration | Implemented |
| Requisitions, budgets and approval workflows | Implemented |
| Supplier onboarding, RFQs and quotation evaluation | Implemented |
| Purchase orders and goods receipts | Implemented |
| Invoice ingestion and three-way matching | Implemented |
| Controlled payment lifecycle and settlement recording | Implemented |
| Manual bank statement reconciliation and payment ageing | Implemented |
| Partial payments and payment allocations | Implemented |
| Contract lifecycle and obligation tracking | Implemented |
| Fees, split bank settlements and FX handling | Implemented; settlement-level FX snapshots, fee components and bank-debit reconciliation are covered by integration tests |
| Bank statement CSV ingestion and supported bank integrations | Planned |
| Supplier delivery integrations and notifications | Planned |
| AI-assisted procurement insights with human oversight | Planned |
| Atomic business-write and audit-event persistence | Implemented for requisition create/update/cancel and purchase-order creation/approval/issue/receipt/revision; additional domains remain under review |
| Expanded integration testing, observability and production deployment | In progress; transaction rollback/race tests cover key procurement and finance workflows |

## Contributing

Business mutations that emit audit events must persist both records in the same MongoDB transaction. Transactional workflows require a replica-set or sharded MongoDB deployment; standalone MongoDB is not supported for those paths. Contributions should preserve the modular domain boundaries, tenant isolation, least-privilege authorization, money/currency invariants and auditability. Add or update tests and the relevant workflow documentation alongside behavior changes. Do not include secrets, production data or confidential supplier documents in issues or pull requests.

## License

No license is currently declared in the repository. All rights and reuse permissions should therefore be treated as reserved unless the repository owner adds an explicit license.

---

**Built as an enterprise-focused portfolio project:** ProcuraOS demonstrates how procurement, supplier collaboration and finance controls can be connected through secure, auditable workflows.
