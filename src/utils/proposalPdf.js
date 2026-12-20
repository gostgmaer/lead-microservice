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
import { termsGroups, workPhases, clientResponsibilities, notIncluded, assumptions, nextSteps, quotationKeyTerms, quotationHowToAccept, invoiceTerms, dealInPlainWords, whoYouAreDealingWith, TERMS } from "./documentCopy.js";
import fs from "fs";
import PDFDocument from "pdfkit";
import { installScriptFallback } from "./pdfScriptFonts.js";

// ─── Palette ──────────────────────────────────────────────────────────────────
const INK = "#1f2937";
const MUTED = "#6b7280";
const FAINT = "#9ca3af";
const ACCENT = "#4338ca";
const SOFT = "#eef2ff";
const LINE = "#e5e7eb";
const GREEN = "#047857";
const GREEN_SOFT = "#ecfdf5";
const AMBER = "#b45309";
const AMBER_SOFT = "#fef3c7";
const ROSE = "#be123c";
const ROSE_SOFT = "#ffe4e6";
const GOLD = "#d97706";

// ─── Unicode font resolution (enables native ₹ and international symbols) ───
const FONT_CANDIDATES = [
	process.env.PROPOSAL_PDF_FONT || "",
	"/usr/share/fonts/dejavu/DejaVuSans.ttf",
	"/usr/share/fonts/ttf-dejavu/DejaVuSans.ttf",
	"/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
	"C:/Windows/Fonts/arial.ttf",
].filter(Boolean);

const BOLD_FONT_CANDIDATES = [
	process.env.PROPOSAL_PDF_FONT_BOLD || "",
	"/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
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
	name: process.env.AGENCY_NAME || process.env.BRAND_NAME || "EasyDev",
	founder: process.env.AGENCY_FOUNDER || "Kishor Sarkar",
	title: process.env.AGENCY_TITLE || "Founder",
	email: process.env.AGENCY_EMAIL || process.env.PUBLIC_CONTACT_EMAIL || "contact@easydev.in",
	phone: process.env.AGENCY_PHONE || "+91 86373 17273",
	website: process.env.AGENCY_WEBSITE || "https://www.easydev.in",
	address: process.env.AGENCY_ADDRESS || "B-12, Andheri West, Mumbai, Maharashtra 400058, India",
	city: process.env.AGENCY_CITY || "Mumbai",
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
			"Direct engineering collaboration & business-hours response coverage",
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
	"Business-hours email support (1-business-day first-response target; no unstaffed 24/7 cover)",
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
// Dates are shown in the business's own timezone, not the server's. The container runs in UTC, so formatting in
// server time printed the previous day for anything generated between midnight and 05:30 in India.
const DOC_TIMEZONE = process.env.AGENCY_TIMEZONE || "Asia/Kolkata";
function formatDate(iso) {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return String(iso);
	return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: DOC_TIMEZONE });
}
/** Calendar day of a date in the document timezone, as a UTC midnight timestamp (for whole-day arithmetic). */
function calendarDay(date) {
	const [y, m, day] = new Intl.DateTimeFormat("en-CA", { timeZone: DOC_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" })
		.format(date)
		.split("-")
		.map(Number);
	return Date.UTC(y, m - 1, day);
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
 * Compute currency amounts for each payment milestone so percentages always sum
 * cleanly to the target total without rounding drift.
 */
function computeMilestones(total, payment) {
	const safeTotal = Math.max(0, Math.round(num(total, 0)));
	const advPct = num(payment?.advancePct, 40);
	const desPct = num(payment?.designPct, 30);
	const launchPct = num(payment?.launchPct, 30);
	const advanceAmount = Math.round((safeTotal * advPct) / 100);
	const designAmount = Math.round((safeTotal * desPct) / 100);
	const launchAmount = Math.max(0, safeTotal - advanceAmount - designAmount);
	return { advanceAmount, designAmount, launchAmount, advPct, desPct, launchPct };
}

/**
 * Build the complete normalized data model across all four document types.
 */
function normalizeProposalData(rawInput = {}) {
	const breakdown = rawInput?.breakdown && typeof rawInput.breakdown === "object" ? rawInput.breakdown : {};
	const raw = { ...breakdown, ...rawInput };
	const documentType = DOC_TYPES.has(raw.documentType) ? raw.documentType : "proposal";
	const currency = String(raw.currency || raw.quotedCurrency || "INR").toUpperCase();
	const P = currencyPrefix(currency);
	const m = (amount) => {
		if (typeof amount === "string") return amount;
		const n = Number(amount);
		if (!Number.isFinite(n)) return "—";
		return `${P}${formatNumberForCurrency(n, currency)}`;
	};

	const profile = getProjectProfile(raw.projectType);
	const agency = { ...DEFAULT_AGENCY, ...(raw.agency || {}) };
	const client = { ...(breakdown.client || {}), ...(raw.client || {}) };
	const clientName =
		raw.clientName ||
		[client.firstName, client.lastName].filter(Boolean).join(" ").trim() ||
		client.name ||
		"Valued Client";
	const company = raw.company || client.company || clientName;

	// Support flat `raw.items` arrays as well as nested `raw.development.items`
	const rawItems = Array.isArray(raw.items) ? raw.items : [];
	const flatDevItems = rawItems.filter((i) => !["launch", "monthly", "hosting", "maintenance"].includes(String(i.category || "").toLowerCase()));
	const flatLaunchItems = rawItems.filter((i) => String(i.category || "").toLowerCase() === "launch");
	const flatMonthlyItems = rawItems.filter((i) => ["monthly", "hosting", "maintenance"].includes(String(i.category || "").toLowerCase()));

	// ── Development line items ────────────────────────────────────────────────
	const mergedDev = { ...(breakdown.development || {}), ...(raw.development || {}) };
	let devItems = Array.isArray(mergedDev.items) && mergedDev.items.length
		? mergedDev.items.map((i) => ({
				component: i.component || i.item || i.name || "Item",
				description: i.description || i.note || "",
				qty: num(i.qty, 1),
				amount: num(i.amount ?? i.unitPrice ?? i.price, 0),
		  }))
		: flatDevItems.length
			? flatDevItems.map((i) => ({
					component: i.component || i.item || i.name || "Item",
					description: i.description || i.note || "",
					qty: num(i.qty, 1),
					amount: num(i.amount ?? i.unitPrice ?? i.price, 0),
			  }))
			: null;
	const explicitDevTotal = mergedDev.total ?? raw.developmentTotal ?? raw.quotedAmount ?? null;
	// A quote that carries only a total must price exactly that total: no invented
	// components, and no default launch fee added on top (see launch fallback below).
	let amountOnly = false;
	if (!devItems) {
		if (explicitDevTotal != null && num(explicitDevTotal) > 0) {
			amountOnly = true;
			devItems = [
				{
					component: "Project Development",
					description: "Design, build and delivery as per the agreed scope",
					qty: 1,
					amount: num(explicitDevTotal),
				},
			];
		} else {
			devItems = DEFAULT_DEV_ITEMS.map((i) => ({ ...i, qty: 1 }));
		}
	}
	const developmentTotal = devItems.reduce((s, i) => s + num(i.qty, 1) * num(i.amount), 0);

	// ── Launch cost ───────────────────────────────────────────────────────────
	const mergedLaunch = { ...(breakdown.launch || {}), ...(raw.launch || {}) };
	let launchItems;
	if (Array.isArray(mergedLaunch.items) && mergedLaunch.items.length) {
		launchItems = mergedLaunch.items.map((i) => ({
			item: i.item || i.name || i.component || "Launch Setup",
			amount: num(i.amount ?? i.price, 0),
		}));
	} else if (flatLaunchItems.length) {
		launchItems = flatLaunchItems.map((i) => ({
			item: i.name || i.item || i.component || "Launch & Provisioning",
			amount: num(i.amount ?? i.price, 0),
		}));
	} else if ((mergedLaunch.total ?? raw.launchTotal) != null && num(mergedLaunch.total ?? raw.launchTotal) > 0) {
		launchItems = [{ item: "Launch, Provisioning & SSL Cutover", amount: num(mergedLaunch.total ?? raw.launchTotal) }];
	} else if (mergedLaunch.total === 0 || raw.launchTotal === 0 || amountOnly) {
		launchItems = [];
	} else if (currency === "INR") {
		launchItems = DEFAULT_LAUNCH_ITEMS.map((i) => ({ ...i }));
	} else {
		launchItems = [
			{ item: "Domain, SSL & Environment Provisioning", amount: 125 },
			{ item: "Initial Cloud Activation & DNS Cutover", amount: 125 },
		];
	}
	const launchTotal =
		(mergedLaunch.total ?? raw.launchTotal) != null
			? num(mergedLaunch.total ?? raw.launchTotal)
			: launchItems.reduce((s, i) => s + (typeof i.amount === "number" ? i.amount : 0), 0);

	// ── Hosting & maintenance ─────────────────────────────────────────────────
	const mergedHosting = { ...(breakdown.hosting || {}), ...(raw.hosting || {}) };
	const mergedMaint = { ...(breakdown.maintenance || {}), ...(raw.maintenance || {}) };
	const explicitFlatMonthly = flatMonthlyItems.length
		? flatMonthlyItems.reduce((s, i) => s + num(i.amount ?? i.price, 0), 0)
		: raw.monthlyTotal != null
			? num(raw.monthlyTotal)
			: null;
	const defaultHostingMonthly = currency === "INR" ? 1000 : 49;
	const hostingMonthly = num(
		mergedHosting.monthly ?? raw.hostingMonthly ?? (explicitFlatMonthly != null ? explicitFlatMonthly : undefined),
		defaultHostingMonthly,
	);
	const hostingYearly = num(mergedHosting.yearly, hostingMonthly * 12);
	const maintenanceRatePct = explicitFlatMonthly != null && mergedMaint.ratePct == null ? 0 : num(mergedMaint.ratePct, 10);
	const maintenanceAnnual = num(mergedMaint.annual, Math.round((developmentTotal * maintenanceRatePct) / 100));
	const maintenanceMonthlyEq = Math.round(maintenanceAnnual / 12);
	const maintStep = currency === "INR" ? 100 : 10;
	const maintenanceRoundedMonthly =
		maintenanceRatePct === 0
			? 0
			: num(mergedMaint.roundedMonthly, roundUpTo(maintenanceMonthlyEq, maintStep));
	const monthlyTotal = explicitFlatMonthly != null && raw.hosting?.monthly == null && raw.maintenance?.ratePct == null
		? explicitFlatMonthly
		: hostingMonthly + maintenanceRoundedMonthly;
	const termYears = num(raw.termYears, 3);
	const termMonths = termYears * 12;
	const monthlyPlanTotal = monthlyTotal * termMonths;

	// ── Commercial line items + discount + tax/GST ────────────────────────────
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
	const discount = num(raw.discount ?? raw.discountAmount, 0);
	const taxable = Math.max(0, oneTimeSubtotal - discount);
	const gstRate = (raw.gstRate ?? raw.taxRate) != null ? Math.max(0, num(raw.gstRate ?? raw.taxRate, 0)) : 0;
	const gstAmount = Math.round((taxable * gstRate) / 100);
	const grandTotal = taxable + gstAmount;
	const proposalSubtotal = grandTotal + monthlyPlanTotal;

	// ── Dates / numbers ───────────────────────────────────────────────────────
	const issueDate = raw.date || raw.issueDate || new Date().toISOString();
	const rawValidity = raw.validityDays ?? raw.validDays;
	let validityDays = rawValidity != null ? num(rawValidity, 14) : 14;
	// A stated valid-until date is used exactly as given. Deriving it as "issue date + N days" drifted by a day
	// depending on the time of day the document was generated (a quote valid until Jan 31 printed as Feb 1).
	let validUntilDate = null;
	if (raw.validUntil && rawValidity == null) {
		const until = new Date(raw.validUntil);
		const from = new Date(issueDate);
		if (Number.isFinite(until.getTime()) && Number.isFinite(from.getTime()) && until > from) {
			validityDays = Math.max(1, Math.round((calendarDay(until) - calendarDay(from)) / 86400000));
			validUntilDate = until.toISOString();
		}
	}
	const dueDate = raw.dueDate || validUntilDate || new Date(new Date(issueDate).getTime() + num(raw.dueDays, validityDays) * 86400000).toISOString();
	const documentNumber =
		raw.documentNumber ||
		raw.proposalNumber ||
		raw.number ||
		raw.proposalId ||
		`${DOC_PREFIX[documentType]}-${Date.now().toString().slice(-6)}`;

	// Payment milestone split normalized cleanly (aligned with ProposalModal 40/30/30 defaults)
	const mergedPayment = { ...(breakdown.payment || {}), ...(raw.payment || {}) };
	const payment = {
		advancePct: num(mergedPayment.advancePct, 40),
		designPct: num(mergedPayment.designPct, 30),
		launchPct: num(mergedPayment.launchPct, 30),
	};
	const milestones = computeMilestones(grandTotal, payment);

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
		clientGstin: raw.clientGstin || raw.clientTaxId || client.gstin || client.taxId || "",
		documentNumber,
		issueDate,
		validityDays,
		dueDate,
		invoiceStatus: raw.invoiceStatus || raw.status || "Unpaid",
		notes: raw.notes || "",
		projectTitle: raw.projectTitle || raw.projectName || `${profile.label} Engagement`,
		projectSummary: (raw.projectSummary || raw.scopeSummary) ? String(raw.projectSummary || raw.scopeSummary).trim() : "",
		projectTypeLabel: profile.label,
		timeline: raw.timeline || raw.estimatedTimeline || derivedTimeline,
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
			Array.isArray(mergedHosting.includes) && mergedHosting.includes.length > 0
				? mergedHosting.includes
				: profile.hostingIncludes,
		maintenanceRatePct,
		maintenanceAnnual,
		maintenanceMonthlyEq,
		maintenanceRoundedMonthly,
		maintenanceIncludes:
			Array.isArray(mergedMaint.includes) && mergedMaint.includes.length > 0
				? mergedMaint.includes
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
		milestones,
		signatureCertificate: raw.signatureCertificate || null,
	};
}

// ─── Renderer factory (shared helpers over a pdfkit doc) ──────────────────────
function createRenderer(doc, ctx) {
	const { left, right, cw, FONT, FONT_BOLD, m } = ctx;
	const top = doc.page.margins.top;
	// Reserve 6pt clearance above bottom margin so PDFKit never triggers uncontrolled auto-breaks mid-block
	const bottom = doc.page.height - doc.page.margins.bottom - 6;
	const printableH = bottom - top;
	const atPageTop = () => doc.y <= top + 6;
	const addCleanPage = () => {
		doc.addPage();
		doc.y = top;
	};
	const ensure = (needed) => {
		if (doc.y + needed > bottom) addCleanPage();
	};
	const sectionTitle = (n, title, { minBody = 72 } = {}) => {
		if (!atPageTop()) doc.moveDown(0.9);
		ensure(42 + minBody);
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
	const subhead = (text, { minBody = 44 } = {}) => {
		const spacing = atPageTop() ? 0 : 8;
		ensure(spacing + 22 + minBody);
		if (!atPageTop()) doc.moveDown(0.35);
		doc.font(FONT_BOLD).fontSize(10.5).fillColor(ACCENT).text(text, left, doc.y, { width: cw });
		doc.y += 4;
		doc.fillColor(INK);
	};
	const measurePara = (text, opts = {}) => {
		const fontName = opts.bold ? FONT_BOLD : FONT;
		const fontSize = opts.fontSize || 10;
		const lineGap = opts.lineGap ?? 2.5;
		return doc.font(fontName).fontSize(fontSize).heightOfString(String(text || ""), { width: cw, lineGap }) + 10;
	};
	const measureBullets = (items) => {
		const w = cw - 14;
		doc.font(FONT).fontSize(9.5);
		return items.reduce((sum, it) => sum + doc.heightOfString(it, { width: w, lineGap: 2 }) + 4, 0) + 8;
	};
	const para = (text, opts = {}) => {
		const fontName = opts.bold ? FONT_BOLD : FONT;
		const fontSize = opts.fontSize || 10;
		const lineGap = opts.lineGap ?? 2.5;
		const textH = doc.font(fontName).fontSize(fontSize).heightOfString(String(text || ""), {
			width: cw,
			lineGap,
		});
		if (textH + 10 <= printableH - 20) {
			ensure(textH + 8);
		} else {
			// Extremely long wall of text: avoid starting with <3 lines at page bottom
			ensure(54);
		}
		doc.font(fontName).fontSize(fontSize).fillColor(opts.color || "#374151").text(text, left, doc.y, {
			width: cw,
			lineGap,
			...opts,
		});
		doc.moveDown(0.35);
	};
	const bullets = (items, { allowSplit = false } = {}) => {
		if (!allowSplit) {
			const totalH = measureBullets(items);
			if (totalH <= printableH - 20) ensure(totalH);
		}
		items.forEach((it) => {
			const w = cw - 14;
			doc.font(FONT).fontSize(9.5);
			const h = doc.heightOfString(it, { width: w, lineGap: 2 });
			ensure(h + 6);
			const y = doc.y;
			doc.circle(left + 3, y + 5, 1.5).fill(ACCENT);
			doc.font(FONT).fontSize(9.5).fillColor("#374151").text(it, left + 12, y, { width: w, lineGap: 2 });
			doc.y = y + h + 4;
		});
		doc.moveDown(0.2);
	};
	const kv = (label, value, opts = {}) => {
		const lw = opts.labelWidth ?? cw * 0.32;
		const valText = String(value || "—");
		const lh = doc.font(FONT_BOLD).fontSize(9.5).heightOfString(String(label || ""), { width: lw });
		const vh = doc.font(FONT).fontSize(9.5).heightOfString(valText, { width: cw - lw });
		const rowH = Math.max(14, lh, vh + 2);
		ensure(rowH + 4);
		const y = doc.y;
		doc.font(FONT_BOLD).fontSize(9.5).fillColor(INK).text(label, left, y, { width: lw });
		doc.font(FONT).fontSize(9.5).fillColor("#374151").text(valText, left + lw, y, { width: cw - lw });
		doc.y = Math.max(doc.y, y + rowH);
	};
	const measureRowHeight = (cols, cells, bold = false) => {
		doc.font(bold ? FONT_BOLD : FONT).fontSize(9.5);
		const heights = cols.map((c, i) => doc.heightOfString(String(cells[i] ?? ""), { width: c.w - 12 }));
		return Math.max(15, ...heights) + 8;
	};
	const measureTable = (cols, rows, { totalRow, gapBefore = 0 } = {}) => {
		const rowsH = rows.reduce((sum, row) => sum + measureRowHeight(cols, row, false), 0);
		const totalH = totalRow ? measureRowHeight(cols, totalRow, true) : 0;
		return (atPageTop() ? 0 : gapBefore) + 20 + rowsH + totalH + 10;
	};
	const table = (cols, rows, { totalRow, gapBefore = 0, allowSplit = false } = {}) => {
		const totalW = cols.reduce((s, c) => s + c.w, 0);
		const fullH = measureTable(cols, rows, { totalRow, gapBefore });
		if (!allowSplit && fullH <= printableH - 12) {
			// Keep compact/standard tables intact on one page instead of splitting mid-table
			ensure(fullH);
		}
		if (gapBefore > 0 && !atPageTop()) doc.y += gapBefore;

		const firstRowH = rows.length
			? measureRowHeight(cols, rows[0], false)
			: totalRow
				? measureRowHeight(cols, totalRow, true)
				: 24;
		const onlyOneWithTotal = rows.length === 1 && totalRow ? measureRowHeight(cols, totalRow, true) : 0;
		ensure(20 + firstRowH + onlyOneWithTotal + 6);

		const drawHeader = () => {
			const hy = doc.y;
			doc.rect(left, hy, totalW, 20).fill("#eef0f4");
			let x = left;
			doc.font(FONT_BOLD).fontSize(8.5).fillColor(MUTED);
			cols.forEach((c) => {
				doc.text(c.label.toUpperCase(), x + 6, hy + 6, { width: c.w - 12, align: c.align || "left" });
				x += c.w;
			});
			doc.y = hy + 20;
		};

		drawHeader();

		const renderRow = (cells, { bold = false, zebra = false, keepWithH = 0 } = {}) => {
			const rowH = measureRowHeight(cols, cells, bold);
			if (doc.y + rowH + keepWithH > bottom) {
				addCleanPage();
				drawHeader();
			}
			const ry = doc.y;
			if (bold) doc.rect(left, ry, totalW, rowH).fill(SOFT);
			else if (zebra) doc.rect(left, ry, totalW, rowH).fill("#fafafb");
			let cx = left;
			cols.forEach((c, i) => {
				doc.font(bold ? FONT_BOLD : FONT).fontSize(9.5).fillColor(bold ? ACCENT : INK)
					.text(String(cells[i] ?? ""), cx + 6, ry + 5, { width: c.w - 12, align: c.align || "left" });
				cx += c.w;
			});
			doc.y = ry + rowH;
			doc.moveTo(left, doc.y).lineTo(left + totalW, doc.y).strokeColor(LINE).lineWidth(0.5).stroke();
		};

		const totalH = totalRow ? measureRowHeight(cols, totalRow, true) : 0;
		rows.forEach((r, i) => {
			// Pull final data row with totalRow onto next page so the total row never strands alone
			const keepWithH = totalRow && i === rows.length - 1 ? totalH : 0;
			renderRow(r, { zebra: i % 2 === 1, keepWithH });
		});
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
		const colGap = 24;
		const colW = (cw - colGap) / 2;
		const measureCol = (lines) => {
			const h0 = doc.font(FONT_BOLD).fontSize(11.5).heightOfString(lines[0] || "", { width: colW });
			const rest = lines.slice(1).filter(Boolean).join("\n");
			const hRest = rest ? doc.font(FONT).fontSize(9).heightOfString(rest, { width: colW }) : 0;
			return 14 + h0 + (rest ? hRest + 4 : 0);
		};
		const neededH = Math.max(measureCol(fromLines), measureCol(toLines)) + 12;
		ensure(neededH);
		const topY = doc.y;
		const col = (x, title, lines) => {
			doc.font(FONT).fontSize(8.5).fillColor(FAINT).text(title.toUpperCase(), x, topY);
			doc.font(FONT_BOLD).fontSize(11.5).fillColor(INK).text(lines[0] || "", x, topY + 12, { width: colW });
			doc.font(FONT).fontSize(9).fillColor(MUTED);
			const rest = lines.slice(1).filter(Boolean).join("\n");
			if (rest) doc.text(rest, x, doc.y + 2, { width: colW });
		};
		col(left, fromTitle, fromLines);
		const leftEnd = doc.y;
		doc.y = topY;
		col(left + colW + colGap, toTitle, toLines);
		doc.y = Math.max(leftEnd, doc.y) + 10;
	};
	return { ensure, atPageTop, addCleanPage, printableH, measurePara, measureBullets, measureTable, sectionTitle, subhead, para, bullets, kv, table, totalBox, parties };
}

/**
 * Draw an official circular EasyDev seal badge using pure PDFKit vector paths.
 */
function drawAgencySeal(doc, cx, cy, d, ctx, opts = {}) {
	const { FONT, FONT_BOLD } = ctx;
	const r = opts.radius || 34;
	const ringColor = opts.color || ACCENT;
	const subtleFill = opts.fill || SOFT;
	doc.save();
	// Soft circular seal body + outer solid + dashed security ring (outside legend zone)
	doc.circle(cx, cy, r).fillAndStroke(subtleFill, ringColor);
	doc.circle(cx, cy, r - 2.5).lineWidth(1.4).strokeColor(ringColor).stroke();
	doc.circle(cx, cy, r - 5.5).lineWidth(0.6).dash(2, { space: 2 }).strokeColor(ringColor).stroke();
	doc.undash();

	// Center ribbon band
	doc.rect(cx - r + 2, cy - 8, (r - 2) * 2, 16).fill(ringColor);
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(7.2).text(d.agency.name.toUpperCase(), cx - r + 3, cy - 3.5, {
		width: (r - 3) * 2,
		align: "center",
		lineBreak: false,
	});

	// Clean unobstructed upper & lower seal legends inside r - 6 zone
	doc.fillColor(ringColor).font(FONT_BOLD).fontSize(4.6).text("AUTHORISED", cx - r + 4, cy - 17, {
		width: (r - 4) * 2,
		align: "center",
		lineBreak: false,
	});
	const loc = String(d.agency.city || "INDIA").toUpperCase();
	doc.font(FONT_BOLD).fontSize(4.4).text(`ISSUED · ${loc}`, cx - r + 4, cy + 12, {
		width: (r - 4) * 2,
		align: "center",
		lineBreak: false,
	});
	doc.restore();
}

/**
 * Draw an emerald ESIGN VERIFIED circular verification badge when client signed electronically.
 */
function drawClientVerifiedSeal(doc, cx, cy, cert, ctx) {
	const { FONT, FONT_BOLD } = ctx;
	const r = 31;
	doc.save();
	doc.circle(cx, cy, r).fillAndStroke(GREEN_SOFT, GREEN);
	doc.circle(cx, cy, r - 3).lineWidth(0.7).dash(2, { space: 2 }).strokeColor(GREEN).stroke();
	doc.undash();
	// Checkmark glyph drawn as crisp vector strokes
	doc.moveTo(cx - 7, cy - 5).lineTo(cx - 2, cy + 1).lineTo(cx + 8, cy - 9)
		.lineWidth(2).lineCap("round").lineJoin("round").strokeColor(GREEN).stroke();
	doc.fillColor(GREEN).font(FONT_BOLD).fontSize(4.6).text("E-SIGN VERIFIED", cx - r + 6, cy + 5.5, {
		width: (r - 6) * 2,
		align: "center",
		lineBreak: false,
	});
	const yr = cert?.signedAt ? new Date(cert.signedAt).toISOString().slice(0, 10) : "";
	if (yr) {
		doc.font(FONT).fontSize(4.4).fillColor(MUTED).text(yr, cx - r + 6, cy + 13.5, {
			width: (r - 6) * 2,
			align: "center",
			lineBreak: false,
		});
	}
	doc.restore();
}

/**
 * Draw a clean stylized vector cursive signature stroke (non-overlapping pure Bezier strokes).
 */
function drawScriptSignature(doc, x, y, color = ACCENT) {
	doc.save();
	doc.strokeColor(color).lineCap("round").lineJoin("round").lineWidth(1.3);
	doc.moveTo(x, y + 12)
		.bezierCurveTo(x + 8, y - 4, x + 16, y + 18, x + 22, y + 4)
		.bezierCurveTo(x + 28, y - 6, x + 30, y + 14, x + 38, y + 7)
		.bezierCurveTo(x + 44, y + 2, x + 48, y + 12, x + 56, y + 6)
		.bezierCurveTo(x + 64, y + 1, x + 72, y + 11, x + 84, y + 5)
		.stroke();
	// Subtle underline flourish
	doc.lineWidth(0.8).moveTo(x + 2, y + 16).bezierCurveTo(x + 30, y + 13, x + 62, y + 17, x + 94, y + 13).stroke();
	doc.restore();
}

function headerBand(doc, ctx, d, title, metaPairs, badge = null) {
	const { left, cw, FONT, FONT_BOLD } = ctx;
	doc.rect(0, 0, doc.page.width, 104).fill(ACCENT);
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(13).text(d.agency.name, left, 28);
	doc.fillColor("#c7d2fe").font(FONT).fontSize(9).text(d.agency.email + (d.agency.phone ? `  ·  ${d.agency.phone}` : ""), left, 46);
	if (d.agency.website) {
		doc.fillColor("#c7d2fe").font(FONT).fontSize(8.5).text(d.agency.website, left, 60);
	}
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(22).text(title, left, 24, { width: cw, align: "right" });
	doc.fillColor("#c7d2fe").font(FONT).fontSize(9).text(metaPairs, left, 54, { width: cw, align: "right" });
	if (badge && badge.text) {
		const bW = Math.max(66, badge.text.length * 7.2 + 18);
		const bx = left + cw - bW;
		const by = 74;
		doc.roundedRect(bx, by, bW, 18, 9).fill(badge.bg || "#ffffff");
		doc.fillColor(badge.fg || ACCENT).font(FONT_BOLD).fontSize(8).text(badge.text.toUpperCase(), bx, by + 5, {
			width: bW,
			align: "center",
			lineBreak: false,
		});
	}
	doc.y = 120;
	doc.fillColor(INK);
}

function measureCertificateHeight(doc, d, ctx) {
	const cert = d.signatureCertificate;
	if (!cert) return 0;
	const { cw, FONT } = ctx;
	const textW = cw - 28;
	const signerLine = `Signed By: ${cert.signerName || d.clientName}`;
	const metaLine = `Executed At (UTC): ${cert.signedAt ? new Date(cert.signedAt).toISOString() : "—"}   ·   IP Address: ${cert.signerIp || "—"}`;
	const consentLine = `Electronic Consent Recorded: Yes ("I accept the terms and conditions electronically")`;
	const hashLine = cert.documentSha256 ? `Document SHA-256: ${cert.documentSha256}` : "";
	const signerH = doc.font(FONT).fontSize(9).heightOfString(signerLine, { width: textW });
	const metaH = doc.font(FONT).fontSize(9).heightOfString(metaLine, { width: textW });
	const consentH = doc.font(FONT).fontSize(9).heightOfString(consentLine, { width: textW });
	const hashH = hashLine ? doc.font(FONT).fontSize(8).heightOfString(hashLine, { width: textW }) + 4 : 0;
	return Math.max(88, 34 + signerH + 3 + metaH + 3 + consentH + hashH + 12);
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
	const boxH = measureCertificateHeight(doc, d, ctx);

	r.ensure(boxH + 14);
	const y = doc.y + 6;
	doc.roundedRect(left, y, cw, boxH, 8).fillAndStroke(GREEN_SOFT, "#a7f3d0");
	let cy = y + 12;
	doc.fillColor(GREEN).font(FONT_BOLD).fontSize(10).text("ELECTRONIC SIGNATURE AUDIT CERTIFICATE (ESIGN / UETA)", left + 14, cy, { width: textW });
	cy += 18;
	doc.fillColor(INK).font(FONT).fontSize(9).text(signerLine, left + 14, cy, { width: textW });
	cy += signerH + 3;
	doc.text(metaLine, left + 14, cy, { width: textW });
	cy += metaH + 3;
	doc.text(consentLine, left + 14, cy, { width: textW });
	cy += consentH + 4;
	if (hashLine) {
		doc.font(FONT).fontSize(7.8).fillColor(MUTED).text(hashLine, left + 14, cy, { width: textW });
	}
	doc.y = y + boxH + 10;
}

// Shared contract-terms section
function renderPlainDeal(doc, r, d, ctx, sectionNo, titleText) {
	const w = dealInPlainWords(d);
	const who = whoYouAreDealingWith(d);
	r.sectionTitle(sectionNo, titleText, { minBody: 28 + r.measureBullets(w.fromUs) });
	r.para("Before the detail, here is the whole deal in a few lines. We want it to be fair to both of us.");
	r.subhead("What you can count on from us", { minBody: r.measureBullets(w.fromUs) });
	r.bullets(w.fromUs);
	r.subhead("What we ask of you", { minBody: r.measureBullets(w.fromYou) });
	r.bullets(w.fromYou);
	r.subhead("What protects both of us", { minBody: r.measureBullets(w.protectsBoth) });
	r.bullets(w.protectsBoth);
	r.subhead("Who you are dealing with", { minBody: who.length * 16 });
	who.forEach(([k, v]) => r.kv(`${k}:`, String(v)));
}

function renderContractTerms(doc, r, d, ctx, sectionNo, titleText = "Terms of the Agreement") {
	const groups = termsGroups(d);
	const prefix = sectionNo ?? parseInt(titleText, 10);
	const totalTermsH = groups.reduce((sum, [, items]) => sum + 28 + r.measureBullets(items), 0);
	r.sectionTitle(sectionNo, titleText, {
		minBody: totalTermsH <= r.printableH - 60 ? totalTermsH : 28 + r.measureBullets(groups[0][1]),
	});
	groups.forEach(([heading, items], i) => {
		const label = Number.isFinite(prefix) ? `${prefix}.${i + 1}  ${heading}` : heading;
		r.subhead(label, { minBody: r.measureBullets(items) });
		r.bullets(items);
	});
}

/**
 * Side-by-side 2-column countersigned execution panel featuring Client authorization
 * on the left (filled dynamically when electronically signed) and EasyDev Authorized
 * Signatory + Vector Official Seal on the right.
 * Optionally owns its sectionTitle + intro paragraph so headings never orphan across page breaks.
 */
function signatureLines(doc, r, d, ctx, opts = {}) {
	const { left, cw, FONT, FONT_BOLD } = ctx;
	const cert = d.signatureCertificate;
	const boxH = 152;
	const headingOffset = opts.heading ? 24 : 0;
	const introH = opts.intro
		? doc.font(FONT).fontSize(10).heightOfString(opts.intro, { width: cw, lineGap: 2.5 }) + 14
		: 0;
	const secHeaderH = opts.sectionTitle ? 48 : 0;
	const certH = cert ? measureCertificateHeight(doc, d, ctx) + 16 : 0;

	// Keep section heading + intro + both signature cards (+ ESIGN certificate) unified cleanly
	const minBlock = secHeaderH + introH + headingOffset + boxH + 18;
	const fullBlock = minBlock + certH;
	const printableH = doc.page.height - doc.page.margins.bottom - doc.page.margins.top - 6;
	r.ensure(fullBlock <= printableH ? fullBlock : minBlock);

	if (opts.sectionTitle) {
		r.sectionTitle(opts.sectionNo ?? null, opts.sectionTitle, { minBody: introH + boxH });
	}
	if (opts.intro) {
		r.para(opts.intro);
	}
	if (opts.heading) {
		if (!r.atPageTop()) doc.moveDown(0.35);
		doc.font(FONT_BOLD).fontSize(10.5).fillColor(ACCENT).text(opts.heading, left, doc.y);
		doc.y += 4;
		doc.fillColor(INK);
	}

	const top = doc.y + 4;
	const gap = 14;
	const colW = (cw - gap) / 2;
	const lx = left;
	const rx = left + colW + gap;

	// Left Card: For Client
	doc.roundedRect(lx, top, colW, boxH, 8).fillAndStroke("#ffffff", LINE);
	doc.rect(lx, top, colW, 24).fill(SOFT);
	doc.fillColor(ACCENT).font(FONT_BOLD).fontSize(8.5).text("FOR CLIENT / AUTHORIZED SIGNATORY", lx + 12, top + 8, { width: colW - 24 });

	if (cert) {
		drawClientVerifiedSeal(doc, lx + colW - 36, top + 58, cert, ctx);
		const signerName = cert.signerName || d.clientName;
		const signedDate = cert.signedAt ? new Date(cert.signedAt).toISOString().replace("T", " ").slice(0, 19) + " UTC" : formatDate(d.issueDate);
		const compText = d.company || d.clientName;
		const compW = colW - 86;
		const compH = doc.font(FONT_BOLD).fontSize(9.5).heightOfString(compText, { width: compW });
		doc.fillColor(INK).font(FONT_BOLD).fontSize(9.5).text(compText, lx + 12, top + 30, { width: compW });
		const signerY = top + 32 + Math.min(22, compH);
		doc.fillColor(MUTED).font(FONT).fontSize(8.2).text(signerName, lx + 12, signerY, { width: compW });
		const sigY = Math.max(top + 66, signerY + 15);
		drawScriptSignature(doc, lx + 14, sigY, GREEN);
		doc.fillColor(GREEN).font(FONT_BOLD).fontSize(8.5).text(`/s/ ${signerName}`, lx + 12, sigY + 21, { width: colW - 24 });
		doc.fillColor(MUTED).font(FONT).fontSize(8).text(`Electronically Executed: ${signedDate}`, lx + 12, sigY + 35, { width: colW - 24 });
		if (d.clientEmail) {
			doc.text(`Verified Email: ${d.clientEmail}`, lx + 12, sigY + 47, { width: colW - 24 });
		}
	} else {
		const compText = d.company || d.clientName;
		const compW = colW - 24;
		const compH = doc.font(FONT_BOLD).fontSize(9.5).heightOfString(compText, { width: compW });
		doc.fillColor(INK).font(FONT_BOLD).fontSize(9.5).text(compText, lx + 12, top + 30, { width: compW });
		const metaY = top + 32 + Math.min(22, compH);
		const subLine = [d.clientName !== d.company ? d.clientName : "", d.clientEmail].filter(Boolean).join("  ·  ");
		doc.fillColor(MUTED).font(FONT).fontSize(7.6).text(subLine, lx + 12, metaY, { width: compW, ellipsis: true, lineBreak: false });
		let fy = Math.max(top + 62, metaY + 14);
		["Name:", "Designation:", "Signature:", "Date:"].forEach((label) => {
			doc.font(FONT).fontSize(8.5).fillColor(MUTED).text(label, lx + 12, fy, { width: 64 });
			doc.moveTo(lx + 78, fy + 9).lineTo(lx + colW - 12, fy + 9).strokeColor(LINE).lineWidth(0.9).stroke();
			fy += 19;
		});
	}

	// Right Card: For Service Provider (EasyDev + Official Seal + Digital Signature)
	doc.roundedRect(rx, top, colW, boxH, 8).fillAndStroke("#ffffff", LINE);
	doc.rect(rx, top, colW, 24).fill(SOFT);
	doc.fillColor(ACCENT).font(FONT_BOLD).fontSize(8.2).text("FOR SERVICE PROVIDER · AUTHORIZED SEAL", rx + 12, top + 8, { width: colW - 24, lineBreak: false });

	drawAgencySeal(doc, rx + colW - 42, top + 66, d, ctx, { radius: 32 });
	doc.fillColor(INK).font(FONT_BOLD).fontSize(10).text(d.agency.name, rx + 12, top + 34, { width: colW - 94 });
	doc.fillColor(MUTED).font(FONT).fontSize(8.5).text(`${d.agency.founder} · ${d.agency.title}`, rx + 12, top + 49, { width: colW - 94 });
	doc.fillColor(FAINT).font(FONT).fontSize(8).text(d.agency.email, rx + 12, top + 62, { width: colW - 94 });

	drawScriptSignature(doc, rx + 14, top + 76, ACCENT);
	doc.fillColor(INK).font(FONT_BOLD).fontSize(8.5).text(d.agency.founder, rx + 12, top + 98, { width: colW - 94 });
	doc.fillColor(MUTED).font(FONT).fontSize(8).text(`Authorized Signatory · ${d.agency.name}`, rx + 12, top + 111, { width: colW - 24 });
	doc.fillColor(FAINT).font(FONT).fontSize(7.8).text(
		`Digitally Issued: ${formatDate(d.issueDate)}${d.agency.gstin ? `  ·  GSTIN: ${d.agency.gstin}` : ""}`,
		rx + 12,
		top + 126,
		{ width: colW - 24 },
	);

	doc.y = top + boxH + 10;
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
	doc.rect(0, 0, doc.page.width, 212).fill(ACCENT);
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(13).text(d.agency.name, left, 42);
	doc.fillColor("#c7d2fe").font(FONT).fontSize(10).text(d.profile.subtitle, left, 62);
	let titleFontSize = 23;
	while (titleFontSize > 16 && doc.font(FONT_BOLD).fontSize(titleFontSize).heightOfString(d.projectTitle, { width: cw }) > 96) {
		titleFontSize -= 2;
	}
	doc.fillColor("#ffffff").font(FONT_BOLD).fontSize(titleFontSize).text(d.projectTitle, left, 100, { width: cw });
	doc.y = 236;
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
		doc.font(FONT_BOLD).fontSize(11).fillColor(INK).text(String(v), left, y + 11, { width: cw });
		doc.moveDown(0.45);
	});

	// Executive Investment Snapshot Card on lower cover page (clamped clear of seal & footer)
	const maxSnapY = doc.page.height - 134 - 118;
	const snapY = Math.min(Math.max(doc.y + 10, 486), maxSnapY);
	doc.roundedRect(left, snapY, cw, 118, 10).fillAndStroke(SOFT, "#c7d2fe");
	doc.fillColor(ACCENT).font(FONT_BOLD).fontSize(9).text("INVESTMENT AT A GLANCE", left + 18, snapY + 14);
	const halfW = (cw - 36) / 2;
	doc.fillColor(MUTED).font(FONT).fontSize(8.5).text("ONE-TIME PROJECT INVESTMENT", left + 18, snapY + 38, { width: halfW });
	doc.fillColor(INK).font(FONT_BOLD).fontSize(17).text(m(d.grandTotal), left + 18, snapY + 50, { width: halfW });
	const taxNote = d.gstRate > 0 ? `Incl. ${d.gstRate}% GST (${m(d.gstAmount)})` : d.discount > 0 ? `After ${m(d.discount)} discount` : "Development & Launch Setup";
	doc.fillColor(MUTED).font(FONT).fontSize(8).text(taxNote, left + 18, snapY + 73, { width: halfW });

	doc.fillColor(MUTED).font(FONT).fontSize(8.5).text(`${d.termYears}-YEAR TOTAL WITH OPTIONAL CARE`, left + 18 + halfW, snapY + 38, { width: halfW, align: "right" });
	doc.fillColor(ACCENT).font(FONT_BOLD).fontSize(15).text(m(d.proposalSubtotal), left + 18 + halfW, snapY + 50, { width: halfW, align: "right" });
	doc.fillColor(MUTED).font(FONT).fontSize(8).text(`${m(d.monthlyTotal)}/mo Optional Care & Hosting  ·  ${d.timeline}`, left + 18 + halfW, snapY + 73, { width: halfW, align: "right" });

	doc.moveTo(left + 18, snapY + 92).lineTo(left + cw - 18, snapY + 92).strokeColor("#c7d2fe").lineWidth(0.7).stroke();
	doc.fillColor(ACCENT).font(FONT_BOLD).fontSize(8.2).text(
		`Milestones: ${d.milestones.advPct}% Kickoff (${m(d.milestones.advanceAmount)})   ·   ${d.milestones.desPct}% Build (${m(d.milestones.designAmount)})   ·   ${d.milestones.launchPct}% Launch (${m(d.milestones.launchAmount)})`,
		left + 18,
		snapY + 99,
		{ width: cw - 36, align: "center" },
	);

	// Bottom cover confidentiality + official agency seal
	drawAgencySeal(doc, left + cw - 38, doc.page.height - 96, d, ctx, { radius: 33 });
	doc.font(FONT).fontSize(8.5).fillColor(FAINT).text(`Confidential: prepared for ${d.company}`, left, doc.page.height - 100);
	doc.text(`© ${new Date(d.issueDate).getFullYear()} ${d.agency.name}. All Rights Reserved.`, left, doc.page.height - 86);
	doc.fillColor(MUTED).font(FONT_BOLD).fontSize(8).text(`Issued electronically by ${d.agency.name} · Ref ${d.documentNumber}`, left, doc.page.height - 70);

	doc.addPage();
	doc.y = doc.page.margins.top;

	r.sectionTitle(1, "A Note From Us");
	r.kv("Date:", formatDate(d.issueDate));
	r.kv("Reference:", d.documentNumber);
	r.kv("Project:", d.projectTypeLabel);
	doc.moveDown(0.4);
	r.para(`Dear ${d.clientName},`);
	r.para(`Thank you for getting in touch about ${d.projectTitle}. We enjoyed learning about ${d.company}, and we are glad to set out how we would approach the work.`);
	r.para(`In the pages that follow you will find what we will build, how the work will run, what it costs, what we need from you, and the terms we work under, all in plain language. The estimated time is ${d.timeline}.`);
	r.para("We put everything in writing before any work begins, so you always know what has been agreed. If something here does not match what you had in mind, tell us and we will change it. We would rather get it right now than fix it later.");
	r.para(`This proposal is valid until ${formatDate(d.dueDate)}. To go ahead, accept it online using the link we emailed you, or sign at the end. We will then contact you within one business day to arrange kickoff.`);
	if (d.notes) r.para(d.notes);
	doc.moveDown(0.2);
	r.para("Warm regards,");
	drawScriptSignature(doc, left, doc.y, ACCENT);
	doc.y += 20;
	doc.font(FONT_BOLD).fontSize(10.5).fillColor(INK).text(d.agency.founder, left, doc.y);
	doc.font(FONT).fontSize(9.5).fillColor(MUTED).text(`${d.agency.title}, ${d.agency.name}\n${d.agency.email}${d.agency.phone ? "  ·  " + d.agency.phone : ""}`, left, doc.y + 2);
	doc.y += 14;

	renderPlainDeal(doc, r, d, ctx, 2, "The Deal in Plain Words");

	const sec2BodyH =
		54 +
		(d.projectSummary ? 26 + r.measurePara(d.projectSummary) : 0) +
		26 +
		r.measureBullets(d.overviewIncludes);
	r.sectionTitle(3, "What We Will Build", {
		minBody: sec2BodyH <= r.printableH - 60 ? sec2BodyH : 110,
	});
	r.kv("Type of project:", d.projectTypeLabel);
	r.kv("Estimated timeline:", d.timeline);
	r.kv("Scope in brief:", d.pages);
	if (d.projectSummary) {
		r.subhead("What you told us", { minBody: r.measurePara(d.projectSummary) });
		r.para(d.projectSummary);
	}
	r.subhead("What is included", { minBody: r.measureBullets(d.overviewIncludes) });
	r.bullets(d.overviewIncludes);

	const phases = workPhases(d);
	const phaseLines = phases.map((p) => `${p.title}: ${p.body}`);
	r.sectionTitle(4, "How the Work Will Run", { minBody: Math.min(r.measureBullets(phaseLines), r.printableH - 60) });
	phases.forEach((p) => {
		r.subhead(p.title, { minBody: r.measurePara(p.body) });
		r.para(p.body);
	});

	const devCols = [{ label: "Component", w: cw * 0.3 }, { label: "Description", w: cw * 0.45 }, { label: "Amount", w: cw * 0.25, align: "right" }];
	const devRows = d.devItems.map((i) => [i.component, i.description || "—", m(i.amount)]);
	const devTotalRow = ["Total Development Cost", "", m(d.developmentTotal)];
	const devTableH = r.measureTable(devCols, devRows, { totalRow: devTotalRow });
	r.sectionTitle(5, "Development Investment", {
		minBody: devTableH <= r.printableH - 60 ? devTableH : 84,
	});
	r.table(devCols, devRows, { totalRow: devTotalRow });

	const launchCols = [{ label: "Setup Item", w: cw * 0.7 }, { label: "Amount", w: cw * 0.3, align: "right" }];
	const launchRows = (d.launchItems.length ? d.launchItems : [{ item: "Provisioning & Deployment Setup", amount: d.launchTotal }]).map((i) => [i.item, m(i.amount)]);
	const launchTotalRow = ["Total Setup Cost", m(d.launchTotal)];
	const launchHasTable = d.launchItems.length > 0 || d.launchTotal > 0;
	const launchH = launchHasTable ? r.measureTable(launchCols, launchRows, { totalRow: launchTotalRow }) : 30;
	r.sectionTitle(6, "Launch & Setup", {
		minBody: launchH <= r.printableH - 60 ? launchH : 84,
	});
	if (launchHasTable) {
		r.table(launchCols, launchRows, { totalRow: launchTotalRow });
	} else {
		r.para(`No separate setup charge is included (${m(0)}).`);
	}

	const sec6BodyH = 22 + r.measureBullets(d.hostingIncludes) + 22 + r.measureBullets(d.maintenanceIncludes) + 60;
	r.sectionTitle(7, "Optional Care: Hosting & Maintenance", {
		minBody: sec6BodyH <= r.printableH - 60 ? sec6BodyH : 120,
	});
	r.para("This part is optional. If you choose it, we keep your project hosted, secure and working after launch for a fixed monthly fee.");
	r.kv("Hosting:", `${m(d.hostingMonthly)} / month (${m(d.hostingYearly)} / year)`);
	r.bullets(d.hostingIncludes);
	r.kv(`Maintenance (${d.maintenanceRatePct}% a year):`, `${m(d.maintenanceAnnual)} / year (about ${m(d.maintenanceRoundedMonthly)} / month)`);
	r.bullets(d.maintenanceIncludes);
	r.totalBox("Combined monthly Care fee", d.monthlyTotal);

	const summaryRows = [
		["Development", m(d.developmentTotal)],
		["Launch & setup", m(d.launchTotal)],
	];
	if (d.discount > 0) summaryRows.push(["Less: discount", `- ${m(d.discount)}`]);
	if (d.gstRate > 0) summaryRows.push([`Plus: GST (${d.gstRate}%)`, m(d.gstAmount)]);
	summaryRows.push(["One-time project total", m(d.grandTotal)]);
	if (d.monthlyTotal > 0) {
		summaryRows.push([`Optional Care (${d.termMonths} months × ${m(d.monthlyTotal)})`, m(d.monthlyPlanTotal)]);
	}
	const sumCols = [{ label: "What", w: cw * 0.7 }, { label: "Amount", w: cw * 0.3, align: "right" }];
	const sumTotalRow = [`${d.termYears}-year total, with optional Care`, m(d.proposalSubtotal)];
	const sumTableH = r.measureTable(sumCols, summaryRows, { totalRow: sumTotalRow });
	r.sectionTitle(8, "Investment Summary", {
		minBody: sumTableH <= r.printableH - 60 ? sumTableH : 96,
	});
	r.table(sumCols, summaryRows, { totalRow: sumTotalRow });

	const needs = clientResponsibilities();
	r.sectionTitle(9, "What We Need From You", { minBody: r.measureBullets(needs) });
	r.bullets(needs);

	const notIn = notIncluded();
	const assume = assumptions(d);
	r.sectionTitle(10, "What Is Not Included, and Our Assumptions", { minBody: Math.min(r.measureBullets(notIn) + 24, r.printableH - 60) });
	r.subhead("Not included unless the scope says so", { minBody: r.measureBullets(notIn) });
	r.bullets(notIn);
	r.subhead("Assumptions", { minBody: r.measureBullets(assume) });
	r.bullets(assume);

	const after = [
		`Defect warranty: for ${TERMS.warrantyDays} days after you sign off the handover we fix defects in what we delivered, at no charge. New features, third-party outages and edits made by others are not covered.`,
		"Support: the optional Care plan gives you business-hours email support with a target of replying within one business day. We do not offer 24/7 cover or a guaranteed fix time.",
		"Security: encrypted connections (HTTPS), enquiry data encrypted at rest, no passwords shared by email or chat, and temporary access removed at handover. EasyDev does not hold SOC 2 or ISO 27001 certification, and we will not claim it.",
	];
	r.sectionTitle(11, "After Launch: Warranty and Support", { minBody: r.measureBullets(after) });
	r.bullets(after);

	renderContractTerms(doc, r, d, ctx, 12, "Terms of the Agreement");

	const steps = nextSteps(d);
	r.sectionTitle(13, "Next Steps", { minBody: r.measureBullets(steps) });
	r.bullets(steps);

	signatureLines(doc, r, d, ctx, {
		sectionNo: 14,
		sectionTitle: "Acceptance",
		intro: "By signing below, on paper or electronically through our secure proposal page, the Client confirms it has read this proposal and accepts the scope, prices and terms in it.",
	});
}

// ─── Subtotal / Discount / GST / Grand Total summary ──────────────────────────
function billingSummary(doc, r, d, ctx, { totalLabel = "Grand Total", color = ACCENT } = {}) {
	const { cw, FONT } = ctx;
	const m = d.money;
	const rows = [["Subtotal", m(d.oneTimeSubtotal)]];
	if (d.discount > 0) rows.push(["Discount", `- ${m(d.discount)}`]);
	rows.push(["Taxable Amount", m(d.taxable)]);
	rows.push([d.gstRate > 0 ? `GST (${d.gstRate}%)` : "GST / Tax (0% / Exempt)", m(d.gstAmount)]);
	const subText = amountInWords(d.grandTotal, d.currency);
	const subH = doc.font(FONT).fontSize(8.5).heightOfString(subText, { width: cw - 32 });
	const boxH = Math.max(56, 36 + subH + 10);
	const estTableH = 20 + rows.length * 24 + 12;
	// Keep summary table AND Total hero box together on the same page
	r.ensure(10 + estTableH + boxH + 12);
	r.table([{ label: "Description", w: cw * 0.62 }, { label: "Amount", w: cw * 0.38, align: "right" }], rows, { gapBefore: 8 });
	r.totalBox(totalLabel, d.grandTotal, color, subText);
}

function lineItemsTable(doc, r, d, ctx, sectionTitleText = null) {
	const { cw } = ctx;
	const m = d.money;
	const cols = [
		{ label: "Item & Scope", w: cw * 0.44 },
		{ label: "Qty", w: cw * 0.1, align: "right" },
		{ label: "Unit Price", w: cw * 0.23, align: "right" },
		{ label: "Total", w: cw * 0.23, align: "right" },
	];
	const rows = d.lineItems.map((i) => [
		i.description ? `${i.item}\n${i.description}` : i.item,
		String(i.qty),
		m(i.unitPrice),
		m(i.total),
	]);
	const tableH = r.measureTable(cols, rows);
	// On Quotation / Invoice Page 1, allow a tall line-item table (>= 6 rows) to start cleanly on Page 1
	// if >= 3 rows fit, continuing onto Page 2 with repeated column headers instead of leaving Page 1 half-empty
	const bottomLimit = doc.page.height - doc.page.margins.bottom - 6;
	const remainingH = bottomLimit - doc.y - (sectionTitleText ? 48 : 0);
	const canStartAndSplitCleanly = rows.length >= 6 && tableH > remainingH && remainingH >= 170;
	if (sectionTitleText) {
		r.sectionTitle(null, sectionTitleText, {
			minBody: canStartAndSplitCleanly ? 150 : (tableH <= r.printableH - 60 ? tableH : 96),
		});
	}
	r.table(cols, rows, { allowSplit: canStartAndSplitCleanly });
}

// ═══════════════════════════════════════════════════════════════════════════════
// QUOTATION
// ═══════════════════════════════════════════════════════════════════════════════
function renderQuotation(doc, r, d, ctx) {
	const m = d.money;
	const ms = d.milestones;
	headerBand(doc, ctx, d, "QUOTATION", `${d.documentNumber}\nIssued: ${formatDate(d.issueDate)}`, {
		text: `VALID ${d.validityDays}D`,
		bg: "#ffffff",
		fg: ACCENT,
	});
	r.parties(
		"From",
		[
			d.agency.name,
			d.agency.address,
			d.agency.email,
			d.agency.phone,
			d.agency.gstin ? `GSTIN: ${d.agency.gstin}` : d.gstRate > 0 ? `GST @ ${d.gstRate}% applies` : "Not registered for GST",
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
	lineItemsTable(doc, r, d, ctx, "Quotation Line Items");
	billingSummary(doc, r, d, ctx, { totalLabel: "Grand Total" });
	const qTerms = quotationKeyTerms(d);
	const qTermsH = r.measureBullets(qTerms) + (d.notes ? 26 + r.measurePara(d.notes) : 0);
	r.sectionTitle(null, "Key Terms", {
		minBody: qTermsH <= r.printableH - 60 ? qTermsH : r.measureBullets(qTerms),
	});
	r.bullets(qTerms);
	if (d.notes) {
		r.subhead("A note from us", { minBody: r.measurePara(d.notes) });
		r.para(d.notes);
	}
	const qNot = notIncluded();
	r.sectionTitle(null, "Not Included", { minBody: r.measureBullets(qNot) });
	r.bullets(qNot);
	const qAccept = quotationHowToAccept(d);
	r.sectionTitle(null, "How to Accept", { minBody: r.measureBullets(qAccept) });
	r.bullets(qAccept);
	doc.moveDown(0.2);
	signatureLines(doc, r, d, ctx, { heading: "Acceptance" });
}

// ═══════════════════════════════════════════════════════════════════════════════
// INVOICE
// ═══════════════════════════════════════════════════════════════════════════════
function invoiceStatusBadge(status) {
	const s = String(status || "Unpaid").toLowerCase();
	if (s.includes("paid") && !s.includes("unpaid")) return { text: "PAID", bg: GREEN_SOFT, fg: GREEN };
	if (s.includes("partial")) return { text: "PARTIAL", bg: AMBER_SOFT, fg: AMBER };
	if (s.includes("overdue")) return { text: "OVERDUE", bg: ROSE_SOFT, fg: ROSE };
	return { text: String(status || "UNPAID").toUpperCase(), bg: "#ffffff", fg: ROSE };
}

function renderInvoice(doc, r, d, ctx) {
	const { left, cw, FONT, FONT_BOLD } = ctx;
	const m = d.money;
	const badge = invoiceStatusBadge(d.invoiceStatus);
	headerBand(
		doc,
		ctx,
		d,
		d.gstRate > 0 && d.agency.gstin ? "TAX INVOICE" : "INVOICE",
		`${d.documentNumber}\nIssued: ${formatDate(d.issueDate)}  ·  Due: ${formatDate(d.dueDate)}`,
		badge,
	);
	r.parties(
		"Billed By",
		[
			d.agency.name,
			d.agency.address,
			d.agency.email,
			d.agency.phone,
			d.agency.gstin ? `GSTIN: ${d.agency.gstin}` : d.gstRate > 0 ? `GST @ ${d.gstRate}% charged` : "Not registered under GST",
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
	lineItemsTable(doc, r, d, ctx, "Billed Services");
	billingSummary(doc, r, d, ctx, { totalLabel: "Total Amount Due", color: GREEN });
	const invBullets = [
		`Please pay ${m(d.grandTotal)} by ${formatDate(d.dueDate)}, quoting reference ${d.documentNumber} so we can match your payment.`,
		d.gstRate > 0
			? `Tax notice: taxable value ${m(d.taxable)} plus ${d.gstRate}% GST (${m(d.gstAmount)}). If you deduct TDS, please send the Form 16A.`
			: d.agency.gstin
				? "Tax notice: zero-rated export under LUT or exempt supply, so no GST is charged. Please keep the e-FIRA or bank advice."
				: "Tax notice: EasyDev is not registered for GST, so no GST is charged. If you deduct TDS, please send the Form 16A.",
		...invoiceTerms(d).filter((t) => /Stay safe|late|Questions/.test(t)),
	];
	const bankPara = d.agency.bank || d.agency.upiId
		? [d.agency.bank, d.agency.upiId ? `UPI ID: ${d.agency.upiId}` : ""].filter(Boolean).join("\n")
		: `Pay by bank transfer or UPI, quoting reference "${d.documentNumber}". Our payment details are in the email this invoice came with; please confirm them with us by phone before you pay for the first time.`;
	const payInstH = r.measurePara(bankPara) + r.measureBullets(invBullets) + (d.notes ? 26 + r.measurePara(d.notes) : 0);
	r.sectionTitle(null, "How to Pay", {
		minBody: payInstH <= r.printableH - 60 ? payInstH : r.measurePara(bankPara) + 64,
	});
	if (d.agency.bank || d.agency.upiId) {
		if (d.agency.bank) r.para(d.agency.bank);
		if (d.agency.upiId) r.para(`UPI ID: ${d.agency.upiId}`, { bold: true });
	} else {
		r.para(bankPara);
	}
	r.bullets(invBullets);
	if (d.notes) {
		r.subhead("Remittance Notes", { minBody: r.measurePara(d.notes) });
		r.para(d.notes);
	}

	// Authorized Billing Authentication Card + EasyDev Seal (kept unified with ESIGN cert when present)
	const authH = 92;
	const certH = d.signatureCertificate ? measureCertificateHeight(doc, d, ctx) + 16 : 0;
	r.ensure(authH + 14 + certH);
	const ay = doc.y + 4;
	doc.roundedRect(left, ay, cw, authH, 8).fillAndStroke("#ffffff", LINE);
	drawAgencySeal(doc, left + cw - 48, ay + authH / 2, d, ctx, { radius: 32, color: GREEN, fill: GREEN_SOFT });
	doc.fillColor(GREEN).font(FONT_BOLD).fontSize(8.5).text("ISSUED ELECTRONICALLY", left + 14, ay + 12, { width: cw - 110 });
	drawScriptSignature(doc, left + 14, ay + 28, ACCENT);
	doc.fillColor(INK).font(FONT_BOLD).fontSize(9).text(`${d.agency.founder} · ${d.agency.title}, ${d.agency.name}`, left + 14, ay + 52, { width: cw - 110 });
	doc.fillColor(MUTED).font(FONT).fontSize(8).text(
		`Invoice ${d.documentNumber} · SAC ${d.agency.sacCode} · Status: ${d.invoiceStatus}`,
		left + 14,
		ay + 66,
		{ width: cw - 110 },
	);
	doc.y = ay + authH + 10;
	renderSignatureCertificate(doc, r, d, ctx);
}

// ═══════════════════════════════════════════════════════════════════════════════
// CONTRACT / SERVICE AGREEMENT
// ═══════════════════════════════════════════════════════════════════════════════
function renderContract(doc, r, d, ctx) {
	const m = d.money;
	headerBand(doc, ctx, d, "SERVICE AGREEMENT", `${d.documentNumber}\nEffective: ${formatDate(d.issueDate)}`, {
		text: d.signatureCertificate ? "SIGNED" : "FOR SIGNATURE",
		bg: "#ffffff",
		fg: ACCENT,
	});
	r.para(`This Service Agreement is made on ${formatDate(d.issueDate)} between ${d.agency.name} ("EasyDev") and ${d.company} ("the Client").`);
	r.parties(
		"EasyDev",
		[d.agency.name, `${d.agency.title}: ${d.agency.founder}`, d.agency.address, d.agency.email],
		"Client",
		[d.company, d.clientName, d.clientEmail, d.clientPhone, d.clientAddress],
	);
	const scopeIntro = `EasyDev will design and deliver "${d.projectTitle}" (reference ${d.documentNumber}). The deliverables are:`;
	const sec1BodyH =
		36 +
		r.measurePara(scopeIntro) +
		(d.projectSummary ? r.measurePara(d.projectSummary) : 0) +
		r.measureBullets(d.overviewIncludes);
	r.sectionTitle(null, "1. The Project", {
		minBody: sec1BodyH <= r.printableH - 60 ? sec1BodyH : 110,
	});
	r.kv("Solution Category:", d.projectTypeLabel);
	r.kv("Delivery Schedule:", d.timeline);
	if (d.projectSummary) r.para(d.projectSummary);
	r.para(scopeIntro);
	r.bullets(d.overviewIncludes);

	const contractRows = [
		["Development (one-time)", m(d.developmentTotal)],
		["Launch & setup (one-time)", m(d.launchTotal)],
	];
	if (d.discount > 0) contractRows.push(["Less: discount", `- ${m(d.discount)}`]);
	if (d.gstRate > 0) contractRows.push([`Plus: GST (${d.gstRate}%)`, m(d.gstAmount)]);
	contractRows.push(["One-time contract total", m(d.grandTotal)]);
	if (d.monthlyTotal > 0) {
		contractRows.push([`Optional Care: hosting & maintenance (${d.termMonths} months × ${m(d.monthlyTotal)})`, m(d.monthlyPlanTotal)]);
	}
	const contractCols = [{ label: "Item", w: d.agency ? ctx.cw * 0.7 : 340 }, { label: "Amount", w: ctx.cw * 0.3, align: "right" }];
	const contractTotalRow = [`${d.termYears}-year total, with optional Care`, m(d.proposalSubtotal)];
	const contractTableH = r.measureTable(contractCols, contractRows, { totalRow: contractTotalRow });
	r.sectionTitle(null, "2. Price", {
		minBody: contractTableH <= r.printableH - 60 ? contractTableH : 96,
	});
	r.table(contractCols, contractRows, { totalRow: contractTotalRow });

	renderPlainDeal(doc, r, d, ctx, null, "3. The Deal in Plain Words");

	renderContractTerms(doc, r, d, ctx, null, "4. Terms of the Agreement");

	if (d.notes) {
		r.sectionTitle(null, "5. Additional Notes", { minBody: Math.min(r.measurePara(d.notes), r.printableH - 60) });
		r.para(d.notes);
	}

	signatureLines(doc, r, d, ctx, {
		sectionNo: null,
		sectionTitle: d.notes ? "6. Signatures" : "5. Signatures",
		intro: `By signing, both sides agree to this Service Agreement and to the Terms & Conditions at ${d.agency.website}/terms, with effect from ${formatDate(d.issueDate)}. Either side may ask a lawyer to read it before signing.`,
	});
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
					// Devanagari/Bengali/Gujarati/Tamil names need their own fonts (DejaVu has no such glyphs).
					installScriptFallback(doc, { bold: FONT_BOLD });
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
