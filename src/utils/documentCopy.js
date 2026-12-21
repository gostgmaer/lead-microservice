/**
 * Plain-language copy for client documents (proposal, quotation, invoice, service agreement).
 *
 * Kept apart from the PDF layout code so wording can be reviewed (by the founder or a lawyer) without reading
 * drawing code. Every function takes the normalised document data `d` built by proposalPdf.js and returns
 * plain strings. Numbers that are choices rather than facts (payment days, notice periods, revision rounds)
 * are named constants at the top so they are easy to find and change.
 *
 * The clauses follow the website Terms & Conditions (content/legal/terms.md). Where a document deliberately
 * differs (payment split, portfolio use, liability cap) the clause says so, so the two never silently conflict.
 *
 * This is a plain-language template, not legal advice: have a lawyer review it before relying on it.
 */

export const TERMS = {
	invoiceDueDays: 7,
	pauseAfterLateDays: 7,
	feedbackBusinessDays: 5,
	deemedAcceptanceBusinessDays: 10,
	revisionRounds: 2,
	warrantyDays: 30,
	careNoticeDays: 30,
	cureDays: 7,
	lateDeliveryDays: 30,
	confidentialityYears: 3,
	negotiationDays: 15,
	hourlyRateInr: 1500,
};

/** "₹1,500 per hour" for INR engagements; otherwise a pointer to the written rate. */
function hourlyRate(d) {
	return d.currency === "INR"
		? `EasyDev's standard hourly rate (${d.money(TERMS.hourlyRateInr)} per hour)`
		: "the hourly rate agreed in writing";
}

/**
 * The full set of engagement terms as [heading, [clause, ...]] groups. Headings are un-numbered here; the
 * renderer prefixes the section number so the same text works in the proposal and in the agreement.
 */
export function termsGroups(d) {
	const m = d.money;
	const ms = d.milestones;
	const a = d.agency;
	const clientEmail = d.clientEmail || "the email address the Client gave us";
	const isAi = /\bAI\b|Automation/i.test(d.projectTypeLabel || "");
	const site = (a.website || "www.easydev.in").replace(/^https?:\/\//, "");

	return [
		[
			"About this agreement",
			[
				`This document, once accepted by the Client, is the agreement between ${a.name} ("EasyDev", "we") and ${d.company} ("the Client", "you") for the project described in it.`,
				`It sits alongside our standard Terms & Conditions at ${a.website || "www.easydev.in"}/terms. Where the two differ, this document wins for this project. Anything it does not cover follows those Terms.`,
				"It is written in plain language on purpose. Either side may ask a lawyer to review it before signing.",
			],
		],
		[
			"Our commitments to you",
			[
				"A fixed price. The price in this document is the price. We will not add charges that are not written here. Anything extra is quoted in writing first and starts only when you approve it.",
				"Honest, early updates. You deal with the people doing the work. If something is going wrong or running late, we tell you as soon as we know, not after a deadline has passed.",
				"Your work and your data stay yours. What we create for you becomes yours when you have paid for it, your data is never held back, and nothing is switched off to make you stay.",
				`No lock-in and no surprises. There are no hidden fees. The optional Care plan runs month to month and you can end it with ${TERMS.careNoticeDays} days' written notice.`,
			],
		],
		[
			"What we will deliver",
			[
				"EasyDev will deliver the scope listed in this document and nothing outside it. If something is not written down here, it is not included.",
				"We work in stages and show progress on a private staging link so you can review it before anything goes live.",
			],
		],
		[
			"Fees, payment and tax",
			[
				`The one-time project fee is ${m(d.grandTotal)}${d.gstRate > 0 ? `, including GST of ${m(d.gstAmount)}` : ""}. It is paid in three parts: ${ms.advPct}% (${m(ms.advanceAmount)}) when you accept, to book the work and begin kickoff; ${ms.desPct}% (${m(ms.designAmount)}) when the prototype or staging version is ready for your review; and ${ms.launchPct}% (${m(ms.launchAmount)}) before launch and handover.`,
				`Each invoice is payable within ${TERMS.invoiceDueDays} days of its date unless it says otherwise. If a payment is more than ${TERMS.pauseAfterLateDays} days late, we may pause work until it is received. We will tell you in writing before we pause, and delivery dates move by the length of the pause.`,
				...(d.monthlyTotal > 0 ? [`The optional Care and hosting plan (${m(d.monthlyTotal)} per month) is billed monthly in advance from launch, and only if you choose it.`] : []),
				"Domain names, third-party hosting, paid plug-ins and licences, and SMS, WhatsApp or payment-gateway charges are not part of the project fee unless this document lists them. You pay those directly to the provider.",
				d.gstRate > 0
					? `GST at ${d.gstRate}% (${m(d.gstAmount)} on a taxable value of ${m(d.taxable)}) is shown separately on the tax invoice. If you deduct TDS, please send us the Form 16A.`
					: "No GST is charged on this engagement (EasyDev is not registered for GST, or the supply is zero-rated). If you deduct TDS, please send us the Form 16A.",
			],
		],
		[
			"Paying safely",
			[
				`We ask for payment only against an invoice sent from ${a.email}. Before your first payment, please confirm our bank details with us by phone, using the number on ${site}. We will never change our bank details by email alone.`,
				"If you receive a message that seems to come from us asking you to pay into a different account, do not pay. Tell us straight away. We will never ask for your passwords, one-time codes, card numbers or net-banking logins.",
				"Each payment is for the stage it is invoiced for, as set out above, and we confirm every payment we receive in writing.",
			],
		],
		[
			"Timeline and what we need from you",
			[
				`The estimated timeline is ${d.timeline}, counted from the day we receive the first payment and the material we need to begin.`,
				"The timeline is an estimate that depends on you. We need accurate requirements, content and brand assets on time; one person who can approve work on your behalf; and feedback within " + `${TERMS.feedbackBusinessDays} business days of each delivery.`,
				"You confirm that the content and materials you give us do not infringe anyone else's rights, and you keep your own backups of anything important. If inputs arrive late, dates move by the same amount.",
			],
		],
		[
			"Review, acceptance and revisions",
			[
				`Each stage is shown to you for review. Feedback that stays within the agreed scope is included, for up to ${TERMS.revisionRounds} rounds of revisions unless the scope says otherwise.`,
				`If we tell you a deliverable is ready and we hear nothing for ${TERMS.deemedAcceptanceBusinessDays} business days, or you launch it or start using it, we will treat it as accepted. This does not affect your warranty.`,
			],
		],
		[
			"If we are late",
			[
				"If we expect to miss the estimated date for a reason within our control, we will tell you as soon as we know and give you a revised date.",
				`If we are more than ${TERMS.lateDeliveryDays} days past the estimated date for a reason within our control, you may end the engagement and be refunded the unearned part of what you have paid, as set out in "Ending the engagement". Delays caused by late inputs or feedback from you do not count.`,
			],
		],
		[
			"Changes to the scope",
			[
				"If you want something added or changed, we will tell you the cost and the effect on the timeline in writing first. Work starts only after you approve it.",
				`Small changes that we can handle within the current stage are charged at ${hourlyRate(d)}. Larger changes are quoted as a separate, priced and timed piece of work.`,
			],
		],
		[
			"Warranty and support",
			[
				`For ${TERMS.warrantyDays} days after you sign off the handover, we will fix defects in what we delivered at no charge. This covers things that do not work as agreed. It does not cover new features, changes of scope, problems caused by third-party services, or edits made by someone else.`,
				`After that, support is available through the optional Care plan: business-hours email support with a target of replying within one business day. We do not offer 24/7 cover or a guaranteed fix time. Either side may end the Care plan with ${TERMS.careNoticeDays} days' written notice.`,
			],
		],
		[
			"Ownership and intellectual property",
			[
				"When the final payment has been received, we assign to you the ownership of the custom work we created for you, in a short written assignment. Until then we own it and you may use it only for review and testing.",
				"We keep our pre-existing tools, code libraries and methods. Where they are part of what we deliver, you receive a non-exclusive, perpetual licence to use them as part of your project.",
				"Open-source components stay under their own licences. Your content, data and brand remain yours throughout.",
			],
		],
		[
			"Handover and leaving",
			[
				"When the final payment is received you get the source code for the custom work, the admin logins, and short written guidance for running it.",
				"You may leave at any time. We will give reasonable help in moving your project to another provider at no charge, and quote any larger migration work in writing first.",
				"We will not lock, disable or withhold anything you have paid for.",
			],
		],
		[
			"Third-party services",
			[
				"Where we can, domains, hosting, payment gateways and other services are set up in accounts that you own, so you are never locked in.",
				"We are not responsible for outages, price changes or policy changes at third-party providers.",
			],
		],
		[
			"Confidentiality",
			[
				`Each side will keep the other's confidential information private, use it only for this project, and not share it except where the law requires it or the other side agrees in writing. This continues for ${TERMS.confidentialityYears} years after the agreement ends.`,
				"Information that is already public, or that the receiving side already had or learned independently, is not confidential.",
			],
		],
		[
			"Data protection and security",
			[
				"You remain responsible for having a lawful basis for any personal data your website or system collects from your own customers, including under India's Digital Personal Data Protection Act, 2023. We handle that data only to build, run and support your project, and only on your instructions.",
				"We use reasonable safeguards: encrypted connections (HTTPS), enquiry data encrypted at rest, access limited to what the work needs, and no passwords shared by email or chat. Temporary access we are given is removed at handover. EasyDev does not hold SOC 2 or ISO 27001 certification.",
				"If we learn that your data has been accessed without permission, we will tell you without undue delay and help you respond. At the end of the engagement we will return or delete your data when you ask.",
			],
		],
		[
			"Using your name publicly",
			[
				"EasyDev will not name the Client, or show its logo, screenshots or project details publicly, without your separate written permission. For this project this replaces the portfolio clause in our standard Terms.",
			],
		],
		[
			"Ending the engagement",
			[
				"Either side may end the engagement by written notice. You pay for the work done up to that date, and we hand over what has been produced, once amounts due are paid.",
				"A deposit paid before any work has started is refunded in full. Once work on a stage has started, the part of that stage's payment for work already done is not refunded, and the unearned part is. If we fail to deliver an agreed stage and the engagement ends as a result, the unearned part of that stage's payment is refunded.",
				`Either side may end the engagement immediately if the other seriously breaches it and does not fix the breach within ${TERMS.cureDays} days of written notice.`,
			],
		],
		[
			"What we can and cannot promise",
			[
				"We build what is described here to a professional standard. We cannot promise business results such as search rankings, traffic, sales or enquiries, because they depend on things outside our control. We will never promise you a specific number.",
				...(isAi
					? ["AI output can be wrong, incomplete or inappropriate. A person at the Client must review anything important before it is sent or relied on, and the Client is responsible for decisions made using AI output. We will help you set up that review."]
					: []),
			],
		],
		[
			"Limits on liability",
			[
				"Neither side is liable to the other for indirect or consequential loss, such as lost profit, lost business or lost data.",
				"EasyDev's total liability under this agreement is limited to the fees the Client has paid for this engagement. For this project this replaces the liability cap in our standard Terms. This cap does not reduce any refund owed under \"Ending the engagement\". Nothing here limits liability that the law does not allow to be limited, such as fraud or wilful misconduct.",
			],
		],
		[
			"Responsibility for content",
			[
				"The Client is responsible for the content, data and materials it supplies and will cover EasyDev's reasonable losses if a claim arises because that content is unlawful or infringes someone's rights.",
				"If something we created for you is found to infringe someone else's rights, we will, at our cost, change it so that it does not, or replace it.",
			],
		],
		[
			"Events outside our control",
			[
				"Neither side is in breach for a delay caused by something it cannot reasonably control, such as natural disaster, power or internet failure, government action, or a provider's outage. The affected side will tell the other promptly and resume as soon as it can.",
			],
		],
		[
			"Notices",
			[
				`Formal notices are sent in writing by email: to ${a.email} for EasyDev, and to ${clientEmail} for the Client, unless one side tells the other of a new address.`,
			],
		],
		[
			"Disagreements and governing law",
			[
				`If we disagree, we will first try to settle it in good faith within ${TERMS.negotiationDays} days. If that fails, we will try mediation under the Mediation Act, 2023, before going to court.`,
				`This agreement is governed by the laws of India. The courts at ${a.city}, ${a.country} have exclusive jurisdiction.`,
			],
		],
		[
			"General",
			[
				"This document and our Terms & Conditions are the whole agreement and replace earlier discussions and proposals. Changes must be in writing and agreed by both sides.",
				"The person signing for the Client confirms they are authorised to bind the organisation named in this document. EasyDev and the Client are independent parties: neither is the other's employee, partner or agent. Each side keeps a copy of the signed agreement.",
				"Neither side may transfer its rights or duties without the other's written consent. If part of this agreement is found unenforceable, the rest stays in force. A delay in enforcing a right is not a waiver of it.",
				"Electronic signatures and click-to-accept confirmations are valid and binding, as the Information Technology Act, 2000 allows. If stamp duty applies in your state, each side will cooperate in having it paid.",
			],
		],
	];
}

/** How the work runs, tied to the payment stages so the client sees what each payment is for. */
export function workPhases(d) {
	const m = d.money;
	const ms = d.milestones;
	return [
		{
			title: "1. Kickoff and written scope",
			body: `You accept this proposal and pay the first ${ms.advPct}% (${m(ms.advanceAmount)}). Within one business day we contact you to arrange a kickoff conversation, confirm the requirements and list the content and access we need from you.`,
		},
		{
			title: "2. Prototype and review",
			body: `We show you a working prototype or staging version on a private link. You review it and give feedback. The second payment, ${ms.desPct}% (${m(ms.designAmount)}), falls due when this version is ready for your review.`,
		},
		{
			title: "3. Build and testing",
			body: "We build the agreed scope, test it across devices and browsers, and fix what we find. You see progress along the way, so there are no surprises at the end.",
		},
		{
			title: "4. Launch and handover",
			body: `Before launch the final ${ms.launchPct}% (${m(ms.launchAmount)}) is paid. We then go live, hand over access and short guidance for updating the site or system, and ownership of the custom work passes to you.`,
		},
		{
			title: "5. After launch",
			body: `Your ${TERMS.warrantyDays}-day defect warranty begins. If you choose the optional Care plan, support and hosting continue month by month.`,
		},
	];
}

export function clientResponsibilities() {
	return [
		"Give us accurate and complete requirements, content, images and brand assets, and do it on time.",
		"Name one person who can approve work and make decisions on your behalf.",
		`Review each delivery and give feedback within ${TERMS.feedbackBusinessDays} business days.`,
		"Give us access to the accounts and systems the project needs (domain, hosting, payment gateway, and so on), and remove that access when we finish.",
		"Make sure what you send us is yours to use, and keep your own backups of anything important.",
		"Pay each invoice on time.",
	];
}

/** What is not covered unless the scope above says so. */
export function notIncluded() {
	return [
		"Domain names, third-party hosting, paid plug-ins, themes and licences (billed by the provider to you).",
		"SMS, WhatsApp, email-sending and payment-gateway transaction charges.",
		"Copywriting, logo and brand design, photography and video, unless listed in the scope.",
		"Features, pages or integrations that are not listed in the scope. We are happy to quote them separately.",
		"Ongoing marketing, advertising and search-engine campaigns.",
		"Migrating historic data or content beyond what the scope lists.",
	];
}

export function assumptions(d) {
	return [
		`Prices are in ${d.currency}${d.gstRate > 0 ? ` and include GST at ${d.gstRate}%` : d.currency === "INR" ? " and exclude GST, which is not charged" : ""}.`,
		`The timeline of ${d.timeline} starts once we have the first payment and the material we need to begin.`,
		"The scope is as listed in this document. Anything else is handled as a change request.",
		`This proposal is valid until the date on the first page. After that the price and timeline may change.`,
	];
}

export function nextSteps(d) {
	return [
		"Read this proposal and tell us if anything is unclear or does not match what you had in mind. We will revise it.",
		"Accept it online using the link in the email we sent you, or sign below. Either way is binding.",
		`Pay the first ${d.milestones.advPct}% (${d.money(d.milestones.advanceAmount)}) using the payment details we send with your invoice.`,
		"We contact you within one business day to arrange kickoff.",
	];
}

/** Short, readable summary of the terms that matter most, for the quotation. */
export function quotationKeyTerms(d) {
	const m = d.money;
	const ms = d.milestones;
	return [
		`Payment: ${ms.advPct}% (${m(ms.advanceAmount)}) on acceptance, ${ms.desPct}% (${m(ms.designAmount)}) at prototype review, ${ms.launchPct}% (${m(ms.launchAmount)}) before launch.`,
		d.gstRate > 0
			? `GST at ${d.gstRate}% (${m(d.gstAmount)}) is included in the total above. If you deduct TDS, please send us the Form 16A.`
			: "No GST is charged. If you deduct TDS, please send us the Form 16A.",
		`This quotation is valid for ${d.validityDays} days. After that the price may change.`,
		`Changes to the scope are quoted in writing first and charged at ${hourlyRate(d)} for small changes.`,
		`We fix defects in what we deliver for ${TERMS.warrantyDays} days after handover at no charge.`,
		"Ownership of the custom work passes to you when the final payment is received. We keep our pre-existing tools and give you a licence to use them with your project.",
		`Stay safe: before your first payment, confirm our bank details with us by phone. We never change them by email alone and never ask for passwords or one-time codes.`,
		`The full terms are in the proposal or service agreement we send on acceptance, and in our Terms & Conditions at ${d.agency.website || "www.easydev.in"}/terms.`,
	];
}

export function quotationHowToAccept(d) {
	return [
		"Reply to the email this quotation came with to say you accept, or sign in the box below.",
		`We will then send an invoice for the first payment (${d.money(d.milestones.advanceAmount)}) and arrange kickoff.`,
	];
}

export function invoiceTerms(d) {
	return [
		`Stay safe: if this is your first payment to us, confirm our bank details by phone before paying, using the number on ${(d.agency.website || "www.easydev.in").replace(/^https?:\/\//, "")}. We never change our bank details by email alone, and we never ask for passwords or one-time codes.`,
		`Please pay within ${TERMS.invoiceDueDays} days of the invoice date, using the reference shown above so we can match your payment.`,
		`If a payment is more than ${TERMS.pauseAfterLateDays} days late we may pause work after telling you in writing.`,
		d.gstRate > 0
			? `This invoice includes GST at ${d.gstRate}% (${d.money(d.gstAmount)}) on a taxable value of ${d.money(d.taxable)}. If you deduct TDS, please send the Form 16A.`
			: "No GST is charged on this invoice. If you deduct TDS, please send the Form 16A.",
		"Questions about this invoice? Reply to the email it came with and we will sort it out.",
	];
}

/** The deal in plain words: what each side gets and gives, and what protects both. */
export function dealInPlainWords(d) {
	return {
		fromUs: [
			"A fixed price. Nothing is added unless you approve it in writing first.",
			"Work shown to you in stages, with each payment tied to visible progress.",
			"A refund of the unearned part of what you have paid if we stop, or fail to deliver an agreed stage.",
			"Ownership of what we build for you, with the source code and logins at handover.",
			"Your data and your name are never used or shown without your say-so.",
		],
		fromYou: [
			"Pay each stage on time.",
			"Give us the content, decisions and feedback we ask for, when we ask.",
			"Tell us early if your plans change.",
			"Only give us material you are allowed to use.",
		],
		protectsBoth: [
			"Everything is in writing before any work starts.",
			"Payment is in three stages, so neither side is far ahead of the other.",
			"Changes are priced and agreed before the work, never after.",
			"Disagreements go to a conversation, then mediation, before any court.",
			"You confirm our bank details by phone before you first pay.",
		],
	};
}

/** Who the client is dealing with, so they can check us. Optional fields appear only when configured. */
export function whoYouAreDealingWith(d) {
	const a = d.agency;
	return [
		["Business", a.name],
		["Run by", `${a.founder}, ${a.title}`],
		["Address", a.address],
		["Email", a.email],
		["Phone", a.phone],
		["Website", a.website],
		...(a.gstin ? [["GSTIN", a.gstin]] : []),
		...(a.pan ? [["PAN", a.pan]] : []),
	].filter(([, v]) => v);
}
