/**
 * Server-side document generator (pdfkit, pure-JS — runs on node:20-alpine).
 *
 * One engine, four document types sharing a single normalized data model + renderer:
 *   • proposal   — full EasyDev scoped solution, SLA & commercial proposal
 *   • quotation  — concise commercial quote (line items, tax summary, amount in words, sign-off)
 *   • invoice    — statutory billing invoice (SAC, GST/tax breakdown, bank/UPI details, status)
 *   • contract   — Master Service Agreement for dual-party / e-signature execution
 *
 * Supports optional Unicode TTF fonts (DejaVuSans) for native ₹ glyph rendering
 * and attaches an ESIGN Verification Certificate when `signatureCertificate` is provided.
 */
import fs from "fs";
import PDFDocument from "pdfkit";

// ─── Palette ──────────────────────────────────────────────────────────────────
const INK = "#1f2937";
const MUTED = "#6b7280";
const FAINT = "#9ca3af";
const ACCENT = "#4338ca";
const SOFT = "#eef2ff";
const LINE = "#e5e7eb";
const GREEN = "#047857";
const GREEN_SOFT = "#ecfdf5";

// ─── Unicode font resolution (enables native ₹ and international symbols) ───
const FONT_CANDIDATES = [
	process.env.PROPOSAL_PDF_FONT || "",
	"/usr/share/fonts/ttf-dejavu/DejaVuSans.ttf",
	"/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
	"C:/Windows/Fonts/arial.ttf",
].filter(Boolean);

const BOLD_FONT_CANDIDATES = [
	process.env.PROPOSAL_PDF_FONT_BOLD || "",
	"/usr/share/fonts/ttf-dejavu/DejaVuSans-Bold.ttf",
	"/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
	"C:/Windows/Fonts/arialbd.ttf",
].filter(Boolean);

const UNICODE_FONT_PATH = FONT_CANDIDATES.find((p) => fs.existsSync(p)) || "";
const UNICODE_BOLD_PATH = BOLD_FONT_CANDIDATES.find((p) => fs.existsSync(p)) || UNICODE_FONT_PATH;
const HAS_UNICODE_FONT = Boolean(UNICODE_FONT_PATH);

const CURRENCY_SYMBOLS = { USD: "$", EUR: "€", GBP: "£", AED: "AED ", AUD: "A$", CAD: "C$", SGD: "S$" };
function currencyPrefix(code) {
	if (code === "INR") return HAS_UNICODE_FONT ? "₹" : "Rs ";
	return CURRENCY_SYMBOLS[code] || `${code} `;
}

const DOC_TYPES = new Set(["proposal", "quotation", "invoice", "contract"]);
const DOC_LABELS = { proposal: "Proposal", quotation: "Quotation", invoice: "Invoice", contract: "Service Agreement" };
const DOC_PREFIX = { proposal: "P", quotation: "Q", invoice: "INV", contract: "SA" };

// ─── Agency Defaults (override cleanly via env vars) ──────────────────────────
const DEFAULT_AGENCY = {
	name: process.env.AGENCY_NAME || process.env.APP_NAME || "EasyDev",
	founder: process.env.AGENCY_FOUNDER || "Kishor Sarkar",
	title: process.env.AGENCY_TITLE || "Founder",
	email: process.env.AGENCY_EMAIL || process.env.PUBLIC_CONTACT_EMAIL || "contact@easydev.in",
	phone: process.env.AGENCY_PHONE || "",
	website: process.env.AGENCY_WEBSITE || "https://easydev.in",
	city: process.env.AGENCY_CITY || "Suri",
	country: process.env.AGENCY_COUNTRY || "India",
	gstin: process.env.AGENCY_GSTIN || "",
	pan: process.env.AGENCY_PAN || "",
	sacCode: process.env.AGENCY_SAC_CODE || "998314",
	bank: process.env.AGENCY_BANK_DETAILS || "",
	upiId: process.env.AGENCY_UPI_ID || "",
};

// ─── Project-Type Specific Copy & Deliverables ────────────────────────────────
const PROJECT_TYPE_PROFILES = {
	website: {
		label: "Custom Business Website",
		subtitle: "Digital Web Platform Proposal",
		letterFocus: "design, responsive engineering, deployment, and long-term management of your custom web platform",
		defaultDeliverables: "Up to 5–8 responsive pages with CMS, SEO, and contact automation",
		defaultTimeline: "2–4 weeks",
		overviewIncludes: [
			"Responsive UI/UX design tailored to your brand",
			"Frontend implementation with modern performance optimization",
			"Lead capture, form validation & automated email notifications",
			"Technical SEO setup (metadata, sitemap, structured schema)",
			"Managed HTTPS cloud deployment & CDN security",
		],
		hostingIncludes: [
			"Managed cloud runtime & automated SSL renewal",
			"Uptime health monitoring & error alerting",
			"Domain DNS management & email routing",
		],
	},
	webapp: {
		label: "Custom Web Application & Portal",
		subtitle: "Full-Stack Web Application Proposal",
		letterFocus: "architecture, full-stack development, authentication, API integration, and managed operation of your web application",
		defaultDeliverables: "Multi-module full-stack web application with role-based access & dashboard",
		defaultTimeline: "2–4 months",
		overviewIncludes: [
			"System architecture & relational/document database schema design",
			"Role-based authentication, session security & audit logging",
			"Interactive frontend workflows & admin/client portal views",
			"REST/webhook integrations & automated notifications",
			"Automated testing, CI/CD pipeline & production cloud deployment",
		],
		hostingIncludes: [
			"Containerized application & database hosting",
			"Automated daily backups, TLS certificates & log monitoring",
			"Zero-downtime staging & production deployment pipeline",
		],
	},
	ecommerce: {
		label: "E-Commerce Platform",
		subtitle: "Commerce & Payments Engineering Proposal",
		letterFocus: "design, storefront engineering, checkout integration, inventory workflows, and managed hosting of your commerce platform",
		defaultDeliverables: "Full storefront, cart, payment gateway integration & order management admin",
		defaultTimeline: "3–5 months",
		overviewIncludes: [
			"Mobile-first product catalog, search & filtering UI",
			"Cart, checkout flow & Razorpay/Stripe payment gateway webhooks",
			"Order lifecycle, transactional email receipts & invoice tracking",
			"Admin inventory, pricing, coupons & fulfillment dashboard",
			"PCI-conscious checkout security & performance optimization",
		],
		hostingIncludes: [
			"High-availability storefront & database hosting",
			"Payment webhook monitoring, SSL & CDN edge caching",
			"Scheduled backups & traffic-spike autoscaling readiness",
		],
	},
	mobile: {
		label: "Mobile Application (iOS & Android)",
		subtitle: "Cross-Platform Mobile Engineering Proposal",
		letterFocus: "UI/UX prototyping, cross-platform mobile development, backend API integration, and app store readiness of your mobile application",
		defaultDeliverables: "Cross-platform mobile app (iOS & Android) backed by cloud APIs & push alerts",
		defaultTimeline: "3–6 months",
		overviewIncludes: [
			"Native-feel UI/UX screens & gesture navigation",
			"Secure token auth, biometric/OTP support & offline caching",
			"Backend REST API integration & push notification pipeline",
			"Cross-device QA testing across iOS and Android viewports",
			"App Store & Google Play submission packaging & handover",
		],
		hostingIncludes: [
			"Backend API & push notification worker infrastructure",
			"Crash/telemetry alerting & encrypted storage",
			"SSL pinning / API gateway security & database backups",
		],
	},
	ai_agents: {
		label: "Autonomous AI Agents & Workflows",
		subtitle: "AI Agent Systems & Automation Proposal",
		letterFocus: "architecture, prompt/tool engineering, guardrail orchestration, evaluation, and managed hosting of your autonomous AI agent platform",
		defaultDeliverables: "Production AI agent orchestration, tool connectors, guardrails & observability dashboard",
		defaultTimeline: "2–4 months",
		overviewIncludes: [
			"Agent workflow & state-machine orchestration design",
			"Tool-calling connectors (CRM, email, databases, webhooks)",
			"Retrieval (RAG) indexing, prompt versioning & hallucination guardrails",
			"Token usage tracking, latency monitoring & dead-letter fallback handling",
			"Human-in-the-loop approval UI & evaluation test harness",
		],
		hostingIncludes: [
			"Managed API workers, vector store & Redis queue infrastructure",
			"Model-provider failover routing & rate/cost budget alerts",
			"Audit logs, encrypted secrets & uptime monitoring",
		],
	},
	ai_automation: {
		label: "AI Workflow & Process Automation",
		subtitle: "Intelligent Process Automation Proposal",
		letterFocus: "design, pipeline engineering, LLM classification/extraction, and reliable deployment of your business workflow automation",
		defaultDeliverables: "Automated AI pipelines with queue retries, webhook triggers & admin visibility",
		defaultTimeline: "1–3 months",
		overviewIncludes: [
			"Business process mapping & deterministic/AI hybrid pipeline design",
			"Document parsing, email/ticket triage & structured data extraction",
			"Asynchronous queue workers with idempotent retries & alerting",
			"Audit dashboard for exception handling & throughput metrics",
			"End-to-end verification tests & production deployment",
		],
		hostingIncludes: [
			"Queue workers, Redis & cloud API runtime",
			"Structured failure alerting & dead-letter replay tooling",
			"Encrypted credentials & periodic model accuracy reviews",
		],
	},
	api_integration: {
		label: "API & Systems Integration",
		subtitle: "Backend Integration Architecture Proposal",
		letterFocus: "design, resilient middleware development, data synchronization, and monitoring of your systems integration",
		defaultDeliverables: "Bidirectional API gateway/sync services with schema validation & retry queues",
		defaultTimeline: "1–2 months",
		overviewIncludes: [
			"API contract mapping, idempotency keys & payload validation",
			"OAuth2 / HMAC / webhook signature verification",
			"Retry queues, dead-letter recovery & rate-limit smoothing",
			"Integration telemetry, structured logs & error alerting",
			"Automated integration test suite & API documentation",
		],
		hostingIncludes: [
			"Managed API service & background sync workers",
			"Secret rotation readiness & TLS encryption",
			"Latency & webhook delivery monitoring",
		],
	},
	dedicated_development: {
		label: "Dedicated Engineering Engagement",
		subtitle: "Dedicated Engineering Pod Proposal",
		letterFocus: "provision, sprint governance, engineering delivery, and ongoing quality assurance under a dedicated engineering engagement",
		defaultDeliverables: "Bi-weekly production sprints, code reviews, automated QA & architectural ownership",
		defaultTimeline: "Ongoing sprint cadence",
		overviewIncludes: [
			"Dedicated full-stack/AI engineering capacity aligned to roadmap",
			"Bi-weekly sprint planning, demos & velocity reporting",
			"PR code reviews, automated test coverage & CI/CD gates",
			"Architecture documentation, runbooks & full IP handover",
			"Direct Slack/Teams collaboration & SLA response coverage",
		],
		hostingIncludes: [
			"Staging & CI/CD preview environments",
			"Observability dashboards & security dependency scanning",
			"Production release support & rollback procedures",
		],
	},
};

function getProjectProfile(projectType) {
	const key = String(projectType || "webapp").toLowerCase().trim();
	if (PROJECT_TYPE_PROFILES[key]) return PROJECT_TYPE_PROFILES[key];
	if (key === "redesign") return { ...PROJECT_TYPE_PROFILES.website, label: "Website Redesign & Modernization" };
	if (key === "maintenance" || key === "consulting") {
		return {
			...PROJECT_TYPE_PROFILES.webapp,
			label: key === "consulting" ? "Technical Architecture & Consulting" : "Managed Maintenance & Support",
			defaultDeliverables: "Technical audits, SLA support, optimization & ongoing enhancements",
			defaultTimeline: "Ongoing / Retainer",
		};
	}
	return PROJECT_TYPE_PROFILES.webapp;
}

const DEFAULT_DEV_ITEMS = [
	{ component: "UI/UX & Architecture Design", description: "System flows, wireframes & component specs", amount: 15000 },
	{ component: "Core Application Development", description: "Frontend & backend modules per agreed scope", amount: 45000 },
	{ component: "Integrations & Notifications", description: "API, email & data workflows", amount: 15000 },
	{ component: "Testing, Security & QA", description: "Automated tests, cross-browser & security checks", amount: 15000 },
	{ component: "Deployment & Handover", description: "Production setup, SSL & documentation", amount: 10000 },
];
const DEFAULT_LAUNCH_ITEMS = [
	{ item: "Domain, SSL & Environment Provisioning", amount: 2500 },
	{ item: "Initial Cloud Activation & DNS Cutover", amount: 2500 },
];
const DEFAULT_MAINTENANCE_INCLUDES = [
	"Minor content & UI configuration updates within existing architecture",
	"Bug fixes & regression patches for delivered features",
	"Security updates, dependency patches & routine system health checks",
	"Technical support during standard business hours with SLA tracking",
	"Performance monitoring & database backup verification",
	"Out-of-scope new modules or structural changes quoted via formal change order",
];

// ─── Numeric, Currency, Date & Word Helpers ───────────────────────────────────
function num(v, fallback = 0) {
	const n = Number(v);
	return Number.isFinite(n) ? n : fallback;
}
function roundUpTo(value, step) {
	return Math.ceil(num(value) / step) * step;
}
function formatDate(iso) {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return String(iso);
	return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
}
function formatNumberForCurrency(n, currency) {
	const locale = currency === "INR" ? "en-IN" : "en-US";
	return n.toLocaleString(locale, { maximumFractionDigits: 2 });
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
	"Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function integerToWords(n) {
	const val = Math.floor(Math.abs(n));
	if (val === 0) return "Zero";
	const chunk = (c) => {
		if (c === 0) return "";
		if (c < 20) return ONES[c];
		if (c < 100) return `${TENS[Math.floor(c / 10)]}${c % 10 ? " " + ONES[c % 10] : ""}`;
		return `${ONES[Math.floor(c / 100)]} Hundred${c % 100 ? " " + chunk(c % 100) : ""}`;
	};
	const parts = [];
	const billions = Math.floor(val / 1e9);
	const millions = Math.floor((val % 1e9) / 1e6);
	const thousands = Math.floor((val % 1e6) / 1e3);
	const rem = val % 1e3;
	if (billions) parts.push(`${chunk(billions)} Billion`);
	if (millions) parts.push(`${chunk(millions)} Million`);
	if (thousands) parts.push(`${chunk(thousands)} Thousand`);
	if (rem) parts.push(chunk(rem));
	return parts.join(" ");
}
function integerToIndianWords(n) {
	const val = Math.floor(Math.abs(n));
	if (val === 0) return "Zero";
	const twoDigit = (c) => {
		if (c === 0) return "";
		if (c < 20) return ONES[c];
		return `${TENS[Math.floor(c / 10)]}${c % 10 ? " " + ONES[c % 10] : ""}`;
	};
	const parts = [];
	const crores = Math.floor(val / 10000000);
	const lakhs = Math.floor((val % 10000000) / 100000);
	const thousands = Math.floor((val % 100000) / 1000);
	const hundreds = Math.floor((val % 1000) / 100);
	const rest = val % 100;
	if (crores) parts.push(`${integerToWords(crores)} Crore`);
	if (lakhs) parts.push(`${twoDigit(lakhs)} Lakh`);
	if (thousands) parts.push(`${twoDigit(thousands)} Thousand`);
	if (hundreds) parts.push(`${ONES[hundreds]} Hundred`);
	if (rest) parts.push(twoDigit(rest));
	return parts.join(" ");
}
function amountInWords(amount, currency = "INR") {
	const rounded = Math.round(num(amount, 0));
	const cur = String(currency || "INR").toUpperCase();
	const unit = cur === "INR" ? "Rupees" : cur === "USD" ? "US Dollars" : cur === "EUR" ? "Euros" : cur === "GBP" ? "Pounds" : cur;
	const words = cur === "INR" ? integerToIndianWords(rounded) : integerToWords(rounded);
	return `${cur} — ${words} ${unit} Only`;
}

/**
 * Build the complete normalized data model across all four document types.
 */
function normalizeProposalData(raw = {}) {
	const documentType = DOC_TYPES.has(raw.documentType) ? raw.documentType : "proposal";
	const currency = String(raw.currency || "INR").toUpperCase();
	const P = currencyPrefix(currency);
	const m = (amount) => {
		if (typeof amount === "string") return amount;
		const n = Number(amount);
		if (!Number.isFinite(n)) return "—";
		return `${P}${formatNumberForCurrency(n, currency)}`;
	};

	const profile = getProjectProfile(raw.projectType);
	const agency = { ...DEFAULT_AGENCY, ...(raw.agency || {}) };
	const client = raw.client || {};
	const clientName =
		raw.clientName ||
		[client.firstName, client.lastName].filter(Boolean).join(" ").trim() ||
		client.name ||
		"Valued Client";
	const company = raw.company || client.company || clientName;

	// ── Development line items ────────────────────────────────────────────────
	let devItems = Array.isArray(raw.development?.items) && raw.development.items.length
		? raw.development.items.map((i) => ({
				component: i.component || i.item || "Item",
				description: i.description || "",
				qty: num(i.qty, 1),
				amount: num(i.amount ?? i.unitPrice, 0),
		  }))
		: null;
	const explicitDevTotal = raw.development?.total ?? raw.quotedAmount ?? null;
	if (!devItems) {
		if (explicitDevTotal != null && num(explicitDevTotal) > 0) {
			const target = num(explicitDevTotal);
			const baseSum = DEFAULT_DEV_ITEMS.reduce((s, i) => s + i.amount, 0);
			let running = 0;
			devItems = DEFAULT_DEV_ITEMS.map((i, idx) => {
				const isLast = idx === DEFAULT_DEV_ITEMS.length - 1;
				const amt = isLast ? target - running : Math.round((i.amount / baseSum) * target);
				running += amt;
				return { ...i, qty: 1, amount: amt };
			});
		} else {
			devItems = DEFAULT_DEV_ITEMS.map((i) => ({ ...i, qty: 1 }));
		}
	}
	const developmentTotal = devItems.reduce((s, i) => s + num(i.amount), 0);

	// ── Launch cost ───────────────────────────────────────────────────────────
	let launchItems;
	if (Array.isArray(raw.launch?.items) && raw.launch.items.length) {
		launchItems = raw.launch.items.map((i) => ({ ...i }));
	} else if (raw.launch?.total != null && num(raw.launch.total) > 0) {
		launchItems = [{ item: "Launch, Provisioning & SSL Cutover", amount: num(raw.launch.total) }];
	} else if (raw.launch?.total === 0) {
		launchItems = [];
	} else {
		launchItems = DEFAULT_LAUNCH_ITEMS.map((i) => ({ ...i }));
	}
	const launchTotal =
		raw.launch?.total != null
			? num(raw.launch.total)
			: launchItems.reduce((s, i) => s + (typeof i.amount === "number" ? i.amount : 0), 0);

	// ── Hosting & maintenance ─────────────────────────────────────────────────
	const hostingMonthly = num(raw.hosting?.monthly, 1000);
	const hostingYearly = num(raw.hosting?.yearly, hostingMonthly * 12);
	const maintenanceRatePct = num(raw.maintenance?.ratePct, 10);
	const maintenanceAnnual = num(raw.maintenance?.annual, Math.round((developmentTotal * maintenanceRatePct) / 100));
	const maintenanceMonthlyEq = Math.round(maintenanceAnnual / 12);
	const maintenanceRoundedMonthly = num(raw.maintenance?.roundedMonthly, roundUpTo(maintenanceMonthlyEq, 100));
	const monthlyTotal = hostingMonthly + maintenanceRoundedMonthly;
	const termYears = num(raw.termYears, 3);
	const termMonths = termYears * 12;
	const monthlyPlanTotal = monthlyTotal * termMonths;
	const proposalSubtotal = developmentTotal + launchTotal + monthlyPlanTotal;

	// ── Commercial line items + tax (quotation / invoice) ─────────────────────
	const lineItems = [
		...devItems.map((i) => ({
			item: i.component,
			description: i.description,
			qty: i.qty,
			unitPrice: i.amount,
			total: num(i.qty, 1) * num(i.amount),
		})),
	];
	if (launchTotal > 0) {
		lineItems.push({
			item: "Launch & Infrastructure Setup",
			description: "Environment provisioning, SSL & deployment",
			qty: 1,
			unitPrice: launchTotal,
			total: launchTotal,
		});
	}
	const oneTimeSubtotal = lineItems.reduce((s, i) => s + i.total, 0);
	const discount = num(raw.discount, 0);
	const taxable = Math.max(0, oneTimeSubtotal - discount);
	const gstRate = raw.gstRate != null ? Math.max(0, num(raw.gstRate, 0)) : 0;
	const gstAmount = Math.round((taxable * gstRate) / 100);
	const grandTotal = taxable + gstAmount;

	// ── Dates / numbers ───────────────────────────────────────────────────────
	const issueDate = raw.date || raw.issueDate || new Date().toISOString();
	let validityDays = raw.validityDays != null ? num(raw.validityDays, 14) : 14;
	if (raw.validUntil && raw.validityDays == null) {
		const until = new Date(raw.validUntil).getTime();
		const from = new Date(issueDate).getTime();
		if (Number.isFinite(until) && Number.isFinite(from) && until > from) {
			validityDays = Math.max(1, Math.ceil((until - from) / 86400000));
		}
	}
	const dueDate = raw.dueDate || new Date(new Date(issueDate).getTime() + num(raw.dueDays, validityDays) * 86400000).toISOString();
	const documentNumber =
		raw.documentNumber ||
		raw.proposalNumber ||
		raw.number ||
		raw.proposalId ||
		`${DOC_PREFIX[documentType]}-${Date.now().toString().slice(-6)}`;

	// Payment milestone split normalized cleanly (aligned with ProposalModal 40/30/30 defaults)
	const payment = {
		advancePct: num(raw.payment?.advancePct, 40),
		designPct: num(raw.payment?.designPct, 30),
		launchPct: num(raw.payment?.launchPct, 30),
	};

	// Estimate timeline fallback if staff didn't specify a custom timeline string
	const estTimeline = raw.estimate?.summary?.estimatedTimeline;
	const derivedTimeline =
		estTimeline?.min != null && estTimeline?.max != null
			? `${estTimeline.min}–${estTimeline.max} ${estTimeline.unit || "months"}`
			: profile.defaultTimeline;

	return {
		documentType,
		docLabel: DOC_LABELS[documentType],
		currency,
		money: m,
		agency,
		profile,
		clientName,
		company,
		clientEmail: client.email || raw.clientEmail || "",
		clientPhone: client.phone || raw.clientPhone || "",
		clientAddress: raw.clientAddress || client.address || "",
		clientGstin: raw.clientGstin || client.gstin || "",
		documentNumber,
		issueDate,
		validityDays,
		dueDate,
		invoiceStatus: raw.invoiceStatus || raw.status || "Unpaid",
		notes: raw.notes || "",
		projectTitle: raw.projectTitle || raw.projectName || `${profile.label} Engagement`,
		projectSummary: raw.projectSummary ? String(raw.projectSummary).trim() : "",
		projectTypeLabel: profile.label,
		timeline: raw.timeline || derivedTimeline,
		pages: raw.pages || profile.defaultDeliverables,
		overviewIncludes:
			Array.isArray(raw.overviewIncludes) && raw.overviewIncludes.length > 0
				? raw.overviewIncludes
				: profile.overviewIncludes,
		devItems,
		developmentTotal,
		launchItems,
		launchTotal,
		hostingMonthly,
		hostingYearly,
		hostingIncludes:
			Array.isArray(raw.hosting?.includes) && raw.hosting.includes.length > 0
				? raw.hosting.includes
				: profile.hostingIncludes,
		maintenanceRatePct,
		maintenanceAnnual,
		maintenanceMonthlyEq,
		maintenanceRoundedMonthly,
		maintenanceIncludes:
			Array.isArray(raw.maintenance?.includes) && raw.maintenance.includes.length > 0
				? raw.maintenance.includes
				: DEFAULT_MAINTENANCE_INCLUDES,
		monthlyTotal,
		termYears,
		termMonths,
		monthlyPlanTotal,
		proposalSubtotal,
		lineItems,
		oneTimeSubtotal,
		discount,
		taxable,
		gstRate,
		gstAmount,
		grandTotal,
		payment,
		signatureCertificate: raw.signatureCertificate || null,
	};
}

// ─── Renderer factory (shared helpers over a pdfkit doc) ──────────────────────
function createRenderer(doc, ctx) {
	const { left, right, cw, FONT, FONT_BOLD, m } = ctx;
	const ensure = (needed) => {
		const bottom = doc.page.height - doc.page.margins.bottom;
		if (doc.y + needed > bottom) doc.addPage();
	};
	const sectionTitle = (n, title) => {
		doc.moveDown(0.9);
		ensure(68);
		const y = doc.y;
		if (n != null) {
			doc.roundedRect(left, y, 26, 26, 6).fill(ACCENT);
			doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(12).text(String(n), left, y + 6, { width: 26, align: "center" });
			doc.fillColor(INK).font(FONT_BOLD).fontSize(14).text(title, left + 36, y + 5, { width: cw - 36 });
		} else {
			doc.fillColor(INK).font(FONT_BOLD).fontSize(14).text(title, left, y + 4, { width: cw });
		}
		doc.y = Math.max(doc.y, y + 28);
		doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor(ACCENT).lineWidth(1.2).stroke();
		doc.y += 10;
		doc.fillColor(INK);
	};
	const subhead = (text) => {
		ensure(28);
		doc.moveDown(0.35);
		doc.font(FONT_BOLD).fontSize(10.5).fillColor(ACCENT).text(text, left, doc.y);
		doc.y += 4;
		doc.fillColor(INK);
	};
	const para = (text, opts = {}) => {
		ensure(28);
		doc.font(opts.bold ? FONT_BOLD : FONT).fontSize(10).fillColor(opts.color || "#374151").text(text, left, doc.y, {
			width: cw,
			lineGap: 2.5,
			...opts,
		});
		doc.moveDown(0.35);
	};
	const bullets = (items) => {
		doc.font(FONT).fontSize(9.5).fillColor("#374151");
		items.forEach((it) => {
			const w = cw - 14;
			const h = doc.heightOfString(it, { width: w });
			ensure(h + 4);
			const y = doc.y;
			doc.circle(left + 3, y + 5, 1.5).fill(ACCENT);
			doc.fillColor("#374151").text(it, left + 12, y, { width: w, lineGap: 2 });
			doc.y = y + h + 4;
		});
		doc.moveDown(0.2);
	};
	const kv = (label, value, opts = {}) => {
		ensure(18);
		const lw = opts.labelWidth ?? cw * 0.32;
		const y = doc.y;
		doc.font(FONT_BOLD).fontSize(9.5).fillColor(INK).text(label, left, y, { width: lw });
		const valText = String(value || "—");
		const vh = doc.font(FONT).fontSize(9.5).heightOfString(valText, { width: cw - lw });
		doc.fillColor("#374151").text(valText, left + lw, y, { width: cw - lw });
		doc.y = Math.max(doc.y, y + Math.max(14, vh + 2));
	};
	const table = (cols, rows, { totalRow } = {}) => {
		const totalW = cols.reduce((s, c) => s + c.w, 0);
		ensure(48);
		const hy = doc.y;
		doc.rect(left, hy, totalW, 20).fill("#eef0f4");
		let x = left;
		doc.font(FONT_BOLD).fontSize(8.5).fillColor(MUTED);
		cols.forEach((c) => {
			doc.text(c.label.toUpperCase(), x + 6, hy + 6, { width: c.w - 12, align: c.align || "left" });
			x += c.w;
		});
		doc.y = hy + 20;
		const renderRow = (cells, { bold = false, zebra = false } = {}) => {
			doc.font(bold ? FONT_BOLD : FONT).fontSize(9.5);
			const heights = cols.map((c, i) => doc.heightOfString(String(cells[i] ?? ""), { width: c.w - 12 }));
			const rowH = Math.max(15, ...heights) + 8;
			ensure(rowH);
			const ry = doc.y;
			if (bold) doc.rect(left, ry, totalW, rowH).fill(SOFT);
			else if (zebra) doc.rect(left, ry, totalW, rowH).fill("#fafafb");
			let cx = left;
			cols.forEach((c, i) => {
				doc.font(bold ? FONT_BOLD : FONT).fillColor(bold ? ACCENT : INK)
					.text(String(cells[i] ?? ""), cx + 6, ry + 5, { width: c.w - 12, align: c.align || "left" });
				cx += c.w;
			});
			doc.y = ry + rowH;
			doc.moveTo(left, doc.y).lineTo(left + totalW, doc.y).strokeColor(LINE).lineWidth(0.5).stroke();
		};
		rows.forEach((r, i) => renderRow(r, { zebra: i % 2 === 1 }));
		if (totalRow) renderRow(totalRow, { bold: true });
		doc.moveDown(0.5);
	};
	const totalBox = (label, value, color = ACCENT, subText = "") => {
		const subH = subText ? doc.font(FONT).fontSize(8.5).heightOfString(subText, { width: cw - 32 }) : 0;
		const boxH = subText ? Math.max(56, 36 + subH + 10) : 44;
		ensure(boxH + 12);
		const y = doc.y + 2;
		doc.roundedRect(left, y, cw, boxH, 8).fill(color);
		doc.fillColor("#dbeafe").font(FONT).fontSize(9.5).text(label.toUpperCase(), left + 16, y + 12);
		doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(18).text(m(value), left, y + 11, { width: cw - 16, align: "right" });
		if (subText) {
			doc.fillColor("#e0e7ff").font(FONT).fontSize(8.5).text(subText, left + 16, y + 36, { width: cw - 32 });
		}
		doc.y = y + boxH + 12;
	};
	const parties = (fromTitle, fromLines, toTitle, toLines) => {
		ensure(86);
		const colGap = 24;
		const colW = (cw - colGap) / 2;
		const top = doc.y;
		const col = (x, title, lines) => {
			doc.font(FONT).fontSize(8.5).fillColor(FAINT).text(title.toUpperCase(), x, top);
			doc.font(FONT_BOLD).fontSize(11.5).fillColor(INK).text(lines[0] || "", x, top + 12, { width: colW });
			doc.font(FONT).fontSize(9).fillColor(MUTED);
			const rest = lines.slice(1).filter(Boolean).join("\n");
			if (rest) doc.text(rest, x, doc.y + 2, { width: colW });
		};
		col(left, fromTitle, fromLines);
		const leftEnd = doc.y;
		doc.y = top;
		col(left + colW + colGap, toTitle, toLines);
		doc.y = Math.max(leftEnd, doc.y) + 10;
	};
	return { ensure, sectionTitle, subhead, para, bullets, kv, table, totalBox, parties };
}

function headerBand(doc, ctx, d, title, metaPairs) {
	const { left, cw, FONT, FONT_BOLD } = ctx;
	doc.rect(0, 0, doc.page.width, 108).fill(ACCENT);
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(13).text(d.agency.name, left, 32);
	doc.fillColor("#c7d2fe").font(FONT).fontSize(9).text(d.agency.email + (d.agency.phone ? `  ·  ${d.agency.phone}` : ""), left, 50);
	if (d.agency.website) {
		doc.fillColor("#c7d2fe").font(FONT).fontSize(8.5).text(d.agency.website, left, 64);
	}
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(22).text(title, left, 28, { width: cw, align: "right" });
	doc.fillColor("#c7d2fe").font(FONT).fontSize(9).text(metaPairs, left, 60, { width: cw, align: "right" });
	doc.y = 128;
	doc.fillColor(INK);
}

function renderSignatureCertificate(doc, r, d, ctx) {
	const cert = d.signatureCertificate;
	if (!cert) return;
	const { left, cw, FONT, FONT_BOLD } = ctx;
	const textW = cw - 28;
	const signerLine = `Signed By: ${cert.signerName || d.clientName}`;
	const metaLine = `Executed At (UTC): ${cert.signedAt ? new Date(cert.signedAt).toISOString() : "—"}   ·   IP Address: ${cert.signerIp || "—"}`;
	const consentLine = `Electronic Consent Recorded: Yes ("I accept the terms and conditions electronically")`;
	const hashLine = cert.documentSha256 ? `Document SHA-256: ${cert.documentSha256}` : "";

	const signerH = doc.font(FONT).fontSize(9).heightOfString(signerLine, { width: textW });
	const metaH = doc.font(FONT).fontSize(9).heightOfString(metaLine, { width: textW });
	const consentH = doc.font(FONT).fontSize(9).heightOfString(consentLine, { width: textW });
	const hashH = hashLine ? doc.font(FONT).fontSize(8).heightOfString(hashLine, { width: textW }) + 4 : 0;
	const boxH = Math.max(92, 34 + signerH + 3 + metaH + 3 + consentH + hashH + 12);

	r.ensure(boxH + 16);
	const y = doc.y + 8;
	doc.roundedRect(left, y, cw, boxH, 8).fillAndStroke(GREEN_SOFT, "#a7f3d0");
	let cy = y + 12;
	doc.fillColor(GREEN).font(FONT_BOLD).fontSize(10.5).text("ELECTRONIC SIGNATURE AUDIT CERTIFICATE (ESIGN / UETA)", left + 14, cy, { width: textW });
	cy += 20;
	doc.fillColor(INK).font(FONT).fontSize(9).text(signerLine, left + 14, cy, { width: textW });
	cy += signerH + 3;
	doc.text(metaLine, left + 14, cy, { width: textW });
	cy += metaH + 3;
	doc.text(consentLine, left + 14, cy, { width: textW });
	cy += consentH + 4;
	if (hashLine) {
		doc.font(FONT).fontSize(8).fillColor(MUTED).text(hashLine, left + 14, cy, { width: textW });
	}
	doc.y = y + boxH + 12;
}

// Shared contract-terms section
function renderContractTerms(doc, r, d, ctx, sectionNo) {
	r.sectionTitle(sectionNo, "Commercial & Legal Terms");
	r.subhead("Payment Schedule");
	r.bullets([
		`${d.payment.advancePct}% advance upon execution to initiate engagement`,
		`${d.payment.designPct}% upon architecture / design milestone approval`,
		`${d.payment.launchPct}% prior to production release & handover`,
		...(d.launchTotal > 0 ? ["One-time setup / launch fees payable before production deployment"] : []),
		...(d.monthlyTotal > 0 ? [`Monthly hosting & maintenance (${d.money(d.monthlyTotal)}/mo) billed monthly in advance`] : []),
	]);
	r.subhead("Taxation");
	r.bullets([
		d.gstRate > 0
			? `Commercial figures above exclude GST unless explicitly itemized; GST @ ${d.gstRate}% applies on tax invoices.`
			: "No GST is charged on this document where supplier is exempt or transaction is zero-rated; applicable statutory taxes will be itemized if due.",
	]);
	r.subhead("Intellectual Property & Ownership");
	r.bullets([
		"Upon receipt of full development payment, ownership of custom code, configurations, and deliverables transfers to the Client.",
		"Pre-existing libraries, open-source packages, and third-party SaaS/LLM APIs remain subject to their respective licenses.",
		"The Service Provider may reference the engagement in its portfolio unless restricted by written NDA.",
	]);
	r.subhead("Cancellation & Change Control");
	r.bullets([
		"Cancellations prior to kickoff incur a 15% administrative and discovery allocation fee against any advance.",
		"Once sprint work has commenced, completed milestones and third-party infrastructure fees remain payable and non-refundable.",
		"Additions outside the agreed scope will be estimated and approved via written revision or change request.",
	]);
	r.subhead("Confidentiality, Liability & Governing Law");
	r.bullets([
		"Both parties agree to keep non-public technical architecture, credentials, and commercial pricing confidential.",
		"Total aggregate liability of the Service Provider shall not exceed total development fees paid under this engagement.",
		`Governed by the laws of ${d.agency.country}; disputes subject to competent courts in ${d.agency.city}.`,
	]);
}

function signatureLines(doc, r, d, ctx) {
	const { left, right, FONT, FONT_BOLD } = ctx;
	doc.moveDown(0.4);
	r.kv("Client Name:", d.clientName);
	r.kv("Organization:", d.company);
	if (d.clientEmail) r.kv("Email:", d.clientEmail);
	doc.moveDown(0.3);
	["Authorized Signatory Name:", "Designation:", "Authorized Signature:", "Date:"].forEach((label) => {
		r.ensure(24);
		const y = doc.y;
		doc.font(FONT).fontSize(9.5).fillColor(INK).text(label, left, y, { width: 185 });
		doc.moveTo(left + 195, y + 10).lineTo(right, y + 10).strokeColor(LINE).lineWidth(1).stroke();
		doc.y = y + 22;
	});
	doc.moveDown(0.4);
	r.para("For and on behalf of:", { bold: true });
	doc.font(FONT_BOLD).fontSize(10.5).fillColor(INK).text(d.agency.name, left, doc.y);
	doc.font(FONT).fontSize(9.5).fillColor(MUTED).text(`${d.agency.founder} · ${d.agency.title}\n${d.agency.email}`, left, doc.y + 2);
	renderSignatureCertificate(doc, r, d, ctx);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PROPOSAL
// ═══════════════════════════════════════════════════════════════════════════════
function renderProposal(doc, r, d, ctx) {
	const { left, cw, FONT, FONT_BOLD } = ctx;
	const m = d.money;

	// Cover Page
	doc.rect(0, 0, doc.page.width, doc.page.height).fill("#ffffff");
	doc.rect(0, 0, doc.page.width, 224).fill(ACCENT);
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(13).text(d.agency.name, left, 48);
	doc.fillColor("#c7d2fe").font(FONT).fontSize(10).text(d.profile.subtitle, left, 68);
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(23).text(d.projectTitle, left, 112, { width: cw });
	doc.y = 260;
	doc.fillColor(INK);
	[
		["Prepared For", `${d.company}${d.company !== d.clientName ? ` (Attn: ${d.clientName})` : ""}`],
		["Prepared By", `${d.agency.name} — ${d.agency.founder}, ${d.agency.title} (${d.agency.email})`],
		["Reference", d.documentNumber],
		["Issue Date", formatDate(d.issueDate)],
		["Valid Until", `${formatDate(d.dueDate)} (${d.validityDays} Calendar Days)`],
	].forEach(([k, v]) => {
		const y = doc.y;
		doc.font(FONT).fontSize(8.5).fillColor(FAINT).text(k.toUpperCase(), left, y);
		doc.font(FONT_BOLD).fontSize(12).fillColor(INK).text(String(v), left, y + 11, { width: cw });
		doc.moveDown(0.75);
	});
	doc.font(FONT).fontSize(8.5).fillColor(FAINT).text("Confidential — Prepared Exclusively for Client Review", left, doc.page.height - 92);
	doc.text(`© ${new Date(d.issueDate).getFullYear()} ${d.agency.name}. All Rights Reserved.`, left, doc.page.height - 78);

	doc.addPage();
	doc.y = doc.page.margins.top;

	r.sectionTitle(1, "Executive Cover Letter");
	r.kv("Date:", formatDate(d.issueDate));
	r.kv("Proposal Ref:", d.documentNumber);
	r.kv("Solution Category:", d.projectTypeLabel);
	doc.moveDown(0.4);
	r.para(`Dear ${d.clientName},`);
	r.para(`Thank you for the opportunity to collaborate with ${d.company}. We are pleased to present this proposal for the ${d.profile.letterFocus}.`);
	r.para(`This document defines the technical scope, deliverables, estimated delivery schedule (${d.timeline}), transparent development investment, and a ${d.termYears}-year operational support option designed for reliability and predictable total cost of ownership.`);
	if (d.notes) r.para(d.notes);
	doc.moveDown(0.3);
	r.para("Sincerely,");
	doc.font(FONT_BOLD).fontSize(10.5).fillColor(INK).text(d.agency.founder, left, doc.y);
	doc.font(FONT).fontSize(9.5).fillColor(MUTED).text(`${d.agency.title}, ${d.agency.name}\n${d.agency.email}`, left, doc.y + 2);

	r.sectionTitle(2, "Project Scope & Deliverables");
	r.kv("Project Category:", d.projectTypeLabel);
	r.kv("Estimated Timeline:", d.timeline);
	r.kv("Deliverable Scope:", d.pages);
	if (d.projectSummary) {
		r.subhead("Requirements Brief");
		r.para(d.projectSummary);
	}
	r.subhead("Key Included Deliverables");
	r.bullets(d.overviewIncludes);

	r.sectionTitle(3, "Development Investment");
	r.table(
		[{ label: "Component", w: cw * 0.3 }, { label: "Description", w: cw * 0.45 }, { label: "Amount", w: cw * 0.25, align: "right" }],
		d.devItems.map((i) => [i.component, i.description || "—", m(i.amount)]),
		{ totalRow: ["Total Development Cost", "", m(d.developmentTotal)] },
	);

	r.sectionTitle(4, "Launch & Infrastructure Setup");
	if (d.launchItems.length > 0 || d.launchTotal > 0) {
		r.table(
			[{ label: "Setup Item", w: cw * 0.7 }, { label: "Amount", w: cw * 0.3, align: "right" }],
			(d.launchItems.length ? d.launchItems : [{ item: "Provisioning & Deployment Setup", amount: d.launchTotal }]).map((i) => [i.item, m(i.amount)]),
			{ totalRow: ["Total Setup Cost", m(d.launchTotal)] },
		);
	} else {
		r.para(`No separate setup charge included (${m(0)}).`);
	}

	r.sectionTitle(5, "Managed Hosting & Maintenance");
	r.kv("Hosting Plan:", `${m(d.hostingMonthly)} / month (${m(d.hostingYearly)} / year)`);
	r.bullets(d.hostingIncludes);
	r.kv(`Annual Maintenance (${d.maintenanceRatePct}%):`, `${m(d.maintenanceAnnual)} / year (~${m(d.maintenanceRoundedMonthly)} / month billed)`);
	r.bullets(d.maintenanceIncludes);
	r.totalBox("Combined Monthly Hosting & Maintenance", d.monthlyTotal);

	r.sectionTitle(6, `${d.termYears}-Year Financial Summary`);
	r.table(
		[{ label: "Investment Item", w: cw * 0.7 }, { label: "Amount", w: cw * 0.3, align: "right" }],
		[
			["One-Time Development", m(d.developmentTotal)],
			["Launch & Setup", m(d.launchTotal)],
			[`Managed Support (${d.termMonths} months × ${m(d.monthlyTotal)})`, m(d.monthlyPlanTotal)],
		],
		{ totalRow: [`${d.termYears}-Year Total (Before GST)`, m(d.proposalSubtotal)] },
	);

	r.sectionTitle(7, "Service Level Agreement (SLA)");
	r.bullets([
		"99.5% target application uptime, excluding scheduled maintenance windows and upstream cloud/API outages.",
		"Standard support requests acknowledged within 24 business hours.",
		"Production outages / P1 defects prioritized within 4–12 business hours.",
	]);

	renderContractTerms(doc, r, d, ctx, 8);

	r.sectionTitle(9, "Client Authorization & Sign-Off");
	r.para("By signing below (physically or electronically via EasyDev's secure proposal portal), the Client confirms acceptance of the scope, pricing, and commercial terms outlined above.");
	signatureLines(doc, r, d, ctx);
}

// ─── Subtotal / Discount / GST / Grand Total summary ──────────────────────────
function billingSummary(doc, r, d, ctx, { totalLabel = "Grand Total", color = ACCENT } = {}) {
	const { cw } = ctx;
	const m = d.money;
	const rows = [["Subtotal", m(d.oneTimeSubtotal)]];
	if (d.discount > 0) rows.push(["Discount", `- ${m(d.discount)}`]);
	rows.push(["Taxable Amount", m(d.taxable)]);
	rows.push([d.gstRate > 0 ? `GST (${d.gstRate}%)` : "GST / Tax (0% / Exempt)", m(d.gstAmount)]);
	r.table([{ label: "Description", w: cw * 0.62 }, { label: "Amount", w: cw * 0.38, align: "right" }], rows);
	r.totalBox(totalLabel, d.grandTotal, color, amountInWords(d.grandTotal, d.currency));
}

function lineItemsTable(doc, r, d, ctx) {
	const { cw } = ctx;
	const m = d.money;
	r.table(
		[
			{ label: "Item & Scope", w: cw * 0.44 },
			{ label: "Qty", w: cw * 0.1, align: "right" },
			{ label: "Unit Price", w: cw * 0.23, align: "right" },
			{ label: "Total", w: cw * 0.23, align: "right" },
		],
		d.lineItems.map((i) => [
			i.description ? `${i.item}\n${i.description}` : i.item,
			String(i.qty),
			m(i.unitPrice),
			m(i.total),
		]),
	);
}

// ═══════════════════════════════════════════════════════════════════════════════
// QUOTATION
// ═══════════════════════════════════════════════════════════════════════════════
function renderQuotation(doc, r, d, ctx) {
	headerBand(doc, ctx, d, "QUOTATION", `${d.documentNumber}\nIssued: ${formatDate(d.issueDate)}`);
	r.parties(
		"From",
		[
			d.agency.name,
			d.agency.email,
			d.agency.phone,
			d.agency.gstin ? `GSTIN: ${d.agency.gstin}` : "",
			`SAC: ${d.agency.sacCode}`,
		],
		"Quote For",
		[
			d.company,
			d.clientName,
			d.clientEmail,
			d.clientAddress,
			d.clientGstin ? `Client GSTIN: ${d.clientGstin}` : "",
		],
	);
	r.kv("Project:", `${d.projectTitle} (${d.projectTypeLabel})`);
	r.kv("Estimated Timeline:", d.timeline);
	r.kv("Valid Until:", `${formatDate(d.dueDate)} (${d.validityDays} days)`);
	doc.moveDown(0.3);
	r.sectionTitle(null, "Quotation Line Items");
	lineItemsTable(doc, r, d, ctx);
	billingSummary(doc, r, d, ctx, { totalLabel: "Grand Total" });
	r.sectionTitle(null, "Commercial Terms");
	r.bullets([
		`Payment Milestones: ${d.payment.advancePct}% advance · ${d.payment.designPct}% design/milestone · ${d.payment.launchPct}% launch`,
		d.gstRate > 0 ? `GST @ ${d.gstRate}% included in Grand Total above.` : "No GST applied on this quotation (unregistered / zero-rated).",
		`Valid for ${d.validityDays} calendar days from ${formatDate(d.issueDate)}.`,
	]);
	if (d.notes) {
		r.sectionTitle(null, "Notes");
		r.para(d.notes);
	}
	doc.moveDown(0.6);
	r.para("Accepted & Approved By:", { bold: true });
	signatureLines(doc, r, d, ctx);
}

// ═══════════════════════════════════════════════════════════════════════════════
// INVOICE
// ═══════════════════════════════════════════════════════════════════════════════
function renderInvoice(doc, r, d, ctx) {
	const { left, cw, FONT } = ctx;
	headerBand(doc, ctx, d, d.gstRate > 0 && d.agency.gstin ? "TAX INVOICE" : "INVOICE", `${d.documentNumber}\nStatus: ${d.invoiceStatus}`);
	r.parties(
		"Billed By",
		[
			d.agency.name,
			d.agency.email,
			d.agency.phone,
			`${d.agency.city}, ${d.agency.country}`,
			d.agency.gstin ? `GSTIN: ${d.agency.gstin}` : "",
			d.agency.pan ? `PAN: ${d.agency.pan}` : "",
			`Service SAC: ${d.agency.sacCode}`,
		],
		"Billed To",
		[
			d.company,
			d.clientName,
			d.clientEmail,
			d.clientPhone,
			d.clientAddress,
			d.clientGstin ? `Client GSTIN: ${d.clientGstin}` : "",
		],
	);
	r.kv("Invoice Number:", d.documentNumber, { labelWidth: cw * 0.24 });
	r.kv("Invoice Date:", formatDate(d.issueDate), { labelWidth: cw * 0.24 });
	r.kv("Payment Due Date:", formatDate(d.dueDate), { labelWidth: cw * 0.24 });
	r.kv("Engagement:", `${d.projectTitle} (${d.projectTypeLabel})`, { labelWidth: cw * 0.24 });
	doc.moveDown(0.3);
	r.sectionTitle(null, "Billed Services");
	lineItemsTable(doc, r, d, ctx);
	billingSummary(doc, r, d, ctx, { totalLabel: "Total Amount Due", color: GREEN });
	r.sectionTitle(null, "Payment Instructions & Tax Notes");
	if (d.agency.bank || d.agency.upiId) {
		if (d.agency.bank) r.para(d.agency.bank);
		if (d.agency.upiId) r.para(`UPI ID: ${d.agency.upiId}`, { bold: true });
	} else {
		r.para(`Remit via Bank Transfer / UPI using Invoice Reference "${d.documentNumber}" (details available via ${d.agency.email}).`);
	}
	r.bullets([
		`Please complete payment by ${formatDate(d.dueDate)}.`,
		d.gstRate > 0
			? `Tax Notice: Amounts itemized above are subtotal + ${d.gstRate}% GST (${d.money(d.gstAmount)}).`
			: "Tax Notice: No GST charged (supplier unregistered / zero-rated export of services).",
		"Late payments exceeding 7 days past due date may pause scheduled sprint/hosting support.",
	]);
	if (d.notes) {
		r.sectionTitle(null, "Notes");
		r.para(d.notes);
	}
	doc.moveDown(0.6);
	doc.font(FONT).fontSize(8.5).fillColor(FAINT).text(
		`System-generated electronic invoice (${d.documentNumber}) issued by ${d.agency.name}.`,
		left,
		doc.y,
		{ width: cw },
	);
}

// ═══════════════════════════════════════════════════════════════════════════════
// CONTRACT / SERVICE AGREEMENT
// ═══════════════════════════════════════════════════════════════════════════════
function renderContract(doc, r, d, ctx) {
	const { left, cw, FONT, FONT_BOLD } = ctx;
	headerBand(doc, ctx, d, "SERVICE AGREEMENT", `${d.documentNumber}\nEffective: ${formatDate(d.issueDate)}`);
	r.para(`This Master Service Agreement ("Agreement") is entered into as of ${formatDate(d.issueDate)} by and between:`);
	r.parties(
		"Service Provider",
		[d.agency.name, `${d.agency.title}: ${d.agency.founder}`, d.agency.email, `${d.agency.city}, ${d.agency.country}`],
		"Client",
		[d.company, d.clientName, d.clientEmail, d.clientPhone, d.clientAddress],
	);
	r.sectionTitle(null, "1. Engagement & Scope");
	r.kv("Solution Category:", d.projectTypeLabel);
	r.kv("Delivery Schedule:", d.timeline);
	r.para(`Service Provider agrees to engineer and deliver "${d.projectTitle}" under Reference ${d.documentNumber} in accordance with the following deliverables:`);
	if (d.projectSummary) r.para(d.projectSummary);
	r.bullets(d.overviewIncludes);

	r.sectionTitle(null, "2. Commercial Summary");
	r.table(
		[{ label: "Item", w: cw * 0.7 }, { label: "Amount", w: cw * 0.3, align: "right" }],
		[
			["Development Investment", d.money(d.developmentTotal)],
			["Launch & Infrastructure Setup", d.money(d.launchTotal)],
			[`Managed Hosting & Maintenance (${d.termMonths} mos × ${d.money(d.monthlyTotal)})`, d.money(d.monthlyPlanTotal)],
		],
		{ totalRow: [`${d.termYears}-Year Total Commitment (${d.gstRate > 0 ? "Excl. GST" : "Excl. Applicable Taxes"})`, d.money(d.proposalSubtotal)] },
	);

	renderContractTerms(doc, r, d, ctx, "3");

	if (d.notes) {
		r.sectionTitle(null, "4. Additional Notes & Special Terms");
		r.para(d.notes);
	}

	r.sectionTitle(null, d.notes ? "5. Execution & Signatures" : "4. Execution & Signatures");
	r.para("IN WITNESS WHEREOF, the parties execute this Agreement as of the Effective Date written above.");
	doc.moveDown(0.4);
	const block = (heading, lines) => {
		r.ensure(110);
		doc.font(FONT_BOLD).fontSize(10.5).fillColor(ACCENT).text(heading, left, doc.y);
		doc.y += 6;
		doc.font(FONT).fontSize(9.5).fillColor(MUTED).text(lines.filter(Boolean).join("   ·   "), left, doc.y, { width: cw });
		doc.y += 6;
		["Name:", "Designation:", "Signature:", "Date:"].forEach((lbl) => {
			r.ensure(22);
			const y = doc.y;
			doc.font(FONT).fontSize(9.5).fillColor(INK).text(lbl, left, y, { width: 105 });
			doc.moveTo(left + 115, y + 10).lineTo(ctx.right, y + 10).strokeColor(LINE).lineWidth(1).stroke();
			doc.y = y + 20;
		});
		doc.moveDown(0.4);
	};
	block("For Service Provider", [d.agency.name, d.agency.founder]);
	block("For Client", [d.company, d.clientName]);
	renderSignatureCertificate(doc, r, d, ctx);
}

const RENDERERS = {
	proposal: renderProposal,
	quotation: renderQuotation,
	invoice: renderInvoice,
	contract: renderContract,
};

/**
 * Generates a formatted A4 PDF buffer for the requested document type.
 * @param {object} input Document payload (see normalizeProposalData).
 * @returns {Promise<Buffer>}
 */
export function buildProposalPdfBuffer(input = {}) {
	const d = normalizeProposalData(input);

	return new Promise((resolve, reject) => {
		try {
			const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true });
			const chunks = [];
			doc.on("data", (c) => chunks.push(c));
			doc.on("end", () => resolve(Buffer.concat(chunks)));
			doc.on("error", reject);

			let FONT = "Helvetica";
			let FONT_BOLD = "Helvetica-Bold";
			if (HAS_UNICODE_FONT) {
				try {
					doc.registerFont("Body", UNICODE_FONT_PATH);
					doc.registerFont("BodyBold", UNICODE_BOLD_PATH);
					FONT = "Body";
					FONT_BOLD = "BodyBold";
				} catch {
					FONT = "Helvetica";
					FONT_BOLD = "Helvetica-Bold";
				}
			}

			const ctx = {
				left: doc.page.margins.left,
				right: doc.page.width - doc.page.margins.right,
				cw: doc.page.width - doc.page.margins.left - doc.page.margins.right,
				FONT,
				FONT_BOLD,
				m: d.money,
			};
			const r = createRenderer(doc, ctx);

			(RENDERERS[d.documentType] || renderProposal)(doc, r, d, ctx);

			// Footer / page numbers — skip cover page for proposals, show on all others or inner pages
			const range = doc.bufferedPageRange();
			const startIdx = d.documentType === "proposal" && range.count > 1 ? range.start + 1 : range.start;
			for (let i = startIdx; i < range.start + range.count; i++) {
				doc.switchToPage(i);
				const prevBottom = doc.page.margins.bottom;
				doc.page.margins.bottom = 0;
				const fy = doc.page.height - 34;
				doc.font(FONT).fontSize(8).fillColor(FAINT).text(`${d.agency.name}  ·  ${d.docLabel} ${d.documentNumber}`, ctx.left, fy, {
					width: ctx.cw / 2,
					align: "left",
					lineBreak: false,
				});
				const pageNo = d.documentType === "proposal" && range.count > 1 ? i - range.start : i - range.start + 1;
				const totalPages = d.documentType === "proposal" && range.count > 1 ? range.count - 1 : range.count;
				doc.text(`Page ${pageNo} of ${totalPages}`, ctx.left + ctx.cw / 2, fy, {
					width: ctx.cw / 2,
					align: "right",
					lineBreak: false,
				});
				doc.page.margins.bottom = prevBottom;
			}

			doc.end();
		} catch (err) {
			reject(err);
		}
	});
}

export { normalizeProposalData, amountInWords, getProjectProfile };
