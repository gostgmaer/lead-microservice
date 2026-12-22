/** Contact-form subjects read "Project enquiry: Website development"; clients should see the project only. */
export function cleanProjectName(value) {
  return String(value ?? '').replace(/^\s*project enquiry:\s*/i, '').trim();
}

/** The name staff gave the project on its latest document, else the lead's own name or subject. */
export function leadProjectName(lead, fallback = 'Your Project') {
  const named = [...(lead?.proposals ?? [])].reverse().find((p) => p?.breakdown?.projectName);
  return cleanProjectName(named?.breakdown?.projectName || lead?.projectName || lead?.subject) || fallback;
}
