/** Display the decoded filename of a catalog URL. */
export function pickerRowLabel(url: string): string {
	const name = new URL(url).pathname.split('/').at(-1)!;
	try {
		return decodeURIComponent(name);
	} catch {
		return name;
	}
}
