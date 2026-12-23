<script>
	import { page } from '$app/state';

	export let data;

	const SITE_ORIGIN = 'https://p2p.kiwi';
	const SITE_NAME = 'p2p.kiwi';
	const OG_IMAGE_PATH = '/opengraph.png';
	const OG_IMAGE_ALT =
		'p2p.kiwi — P2P screen sharing. Share your screen with anyone, anywhere, anytime.';

	$: canonicalPath =
		page.url.pathname === '/' ? '/' : page.url.pathname.replace(/\/$/, '');
	$: canonicalUrl = `${SITE_ORIGIN}${canonicalPath}`;
	$: ogImage = `${SITE_ORIGIN}${OG_IMAGE_PATH}`;
</script>

<svelte:head>
	<title>{data.title}</title>
	<meta name="description" content={data.description} />
	<link rel="canonical" href={canonicalUrl} />
	<meta property="og:type" content="website" />
	<meta property="og:locale" content="en_US" />
	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:url" content={canonicalUrl} />
	<meta property="og:title" content={data.title} />
	<meta property="og:description" content={data.description} />
	<meta property="og:image" content={ogImage} />
	<meta property="og:image:secure_url" content={ogImage} />
	<meta property="og:image:type" content="image/png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content={OG_IMAGE_ALT} />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={data.title} />
	<meta name="twitter:description" content={data.description} />
	<meta name="twitter:image" content={ogImage} />
	<meta name="twitter:image:alt" content={OG_IMAGE_ALT} />
</svelte:head>
