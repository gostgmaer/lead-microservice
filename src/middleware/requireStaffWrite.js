import { canAccessLeads, LEAD_PERMISSIONS } from "../utils/leadRules.js";

// These routes mint EasyDev-branded documents (and, for non-preview, store them in the file bucket).
// A valid login is not enough: customer accounts share the tenant, so require staff lead-write access.
export const requireStaffWrite = (req, res, next) => {
	if (!req.user) return res.status(401).json({ success: false, message: "Access denied. Authentication required" });
	if (canAccessLeads({ kind: "write", permissions: req.user.permissions, roles: req.user.roles })) return next();
	return res
		.status(403)
		.json({ success: false, message: `Access denied. Required permission: ${LEAD_PERMISSIONS.write.join(" or ")}` });
};
