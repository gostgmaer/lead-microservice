// Rejects document input that would otherwise render a plausible-looking but wrong PDF
// (zero/negative quantities silently coerced, discounts that wipe out the total, absurd tax).
// Throws a plain Error with `statusCode` 400 so callers can map it without importing AppError.

function bad(message) {
	const err = new Error(message);
	err.statusCode = 400;
	err.name = 'BadRequestError';
	return err;
}

const isNum = (v) => v !== null && v !== '' && Number.isFinite(Number(v));

export function assertProposalInputSane(body = {}) {
	const items = body.development?.items ?? body.breakdown?.development?.items;
	let itemsTotal = 0;
	if (Array.isArray(items)) {
		items.forEach((it, idx) => {
			const label = `Item ${idx + 1}`;
			const amount = it?.amount ?? it?.unitPrice ?? it?.price;
			if (amount !== undefined && (!isNum(amount) || Number(amount) < 0)) throw bad(`${label}: amount must be zero or more.`);
			if (it?.qty !== undefined && (!isNum(it.qty) || Number(it.qty) <= 0)) throw bad(`${label}: quantity must be greater than zero.`);
			itemsTotal += (it?.qty !== undefined ? Number(it.qty) : 1) * (isNum(amount) ? Number(amount) : 0);
		});
	}
	if (body.discount !== undefined && body.discount !== null && body.discount !== '') {
		if (!isNum(body.discount) || Number(body.discount) < 0) throw bad('Discount must be zero or more.');
		const base = itemsTotal > 0 ? itemsTotal : Number(body.development?.total ?? body.quotedAmount ?? 0);
		if (base > 0 && Number(body.discount) > base) throw bad('Discount cannot be larger than the amount it is applied to.');
	}
	const gst = body.gstRate ?? body.taxRate;
	if (gst !== undefined && gst !== null && gst !== '' && (!isNum(gst) || Number(gst) < 0 || Number(gst) > 100)) {
		throw bad('Tax rate must be between 0 and 100.');
	}
}
