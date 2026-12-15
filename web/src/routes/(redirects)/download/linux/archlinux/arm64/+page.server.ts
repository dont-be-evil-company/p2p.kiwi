import { redirect } from '@sveltejs/kit';
import { DOWNLOAD_URLS } from '#lib/downloads';

export function load() {
	redirect(302, DOWNLOAD_URLS.LINUX_ARCHLINUX_ARM64, { external: true });
}
