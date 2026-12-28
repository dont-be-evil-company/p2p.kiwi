<script lang="ts">
	import HeadComponent from '#lib/HeadComponent.svelte';
	import CodeBlock from '#lib/CodeBlock.svelte';
	import { onMount } from 'svelte';
	import { browser } from '$app/environment';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';

	// Supplied at website build time after checking the released public key and assets.
	const archSigningFingerprint = (
		import.meta.env.VITE_ARCH_SIGNING_FINGERPRINT ?? ''
	).toUpperCase();
	const archSignedReleaseTag = import.meta.env.VITE_ARCH_SIGNED_RELEASE_TAG ?? '';
	const archReleaseBase =
		/^[0-9A-F]{40}$/.test(archSigningFingerprint) && /^v\d+\.\d+\.\d+$/.test(archSignedReleaseTag)
			? `https://github.com/dont-be-evil-company/p2p.kiwi/releases/download/${archSignedReleaseTag}`
			: '';
	const archKeyDownload = `curl --fail --location --output p2p-kiwi-arch-signing-key.asc ${archReleaseBase}/p2p-kiwi-arch-signing-key.asc\ngpg --show-keys --with-fingerprint p2p-kiwi-arch-signing-key.asc`;
	const archKeyTrust = `sudo pacman-key --add p2p-kiwi-arch-signing-key.asc\nsudo pacman-key --lsign-key ${archSigningFingerprint}`;
	const archInstallCommand = (arch: string) =>
		`sudo pacman -U ${archReleaseBase}/p2p-kiwi_${arch}.pkg.tar.zst`;

	const installSystems = [
		{
			name: 'Linux',
			value: 'linux'
		},
		{
			name: 'Arch Linux',
			value: 'archlinux'
		},
		{
			name: 'macOS',
			value: 'macos'
		},
		{
			name: 'Windows',
			value: 'windows'
		},
		{
			name: 'manual',
			value: 'manual'
		}
	] as const;

	type InstallSystem = (typeof installSystems)[number]['value'];

	let installSystem: InstallSystem | null = $state(null);
	let form: HTMLFormElement | undefined = $state(undefined);

	const isValidInstallSystem = (value: string): value is InstallSystem => {
		return installSystems.some((system) => system.value === value);
	};

	const detectInstallSystem = (): InstallSystem => {
		if (!browser) return 'manual';

		const userAgent = navigator.userAgent.toLowerCase();
		const platform = navigator.platform.toLowerCase();

		const isMobile =
			/android|iphone|ipad|ipod/.test(userAgent) ||
			(platform === 'macintel' && navigator.maxTouchPoints > 1);

		if (isMobile) {
			return 'manual';
		}

		if (platform.includes('win') || userAgent.includes('windows')) {
			return 'windows';
		}

		if (platform.includes('mac') || userAgent.includes('macintosh')) {
			return 'macos';
		}

		if (platform.includes('linux') || userAgent.includes('linux')) {
			return 'linux';
		}

		return 'manual';
	};

	const changeSystem = (sys: string) => {
		if (!browser || !isValidInstallSystem(sys)) return;

		installSystem = sys;

		const url = new URL(window.location.href);

		if (url.searchParams.get('type') === sys) return;

		url.searchParams.set('type', sys);

		void goto(url, {
			shallow: true,
			replace: true,
			state: page.state
		});
	};

	const onInstallSystemChange = () => {
		if (!browser || !form) return;

		const typeParam = new FormData(form).get('type');

		if (typeof typeParam === 'string') {
			changeSystem(typeParam);
		}
	};

	const onMountInstallSystemDetect = () => {
		if (!browser) return;

		const url = new URL(window.location.href);
		const typeParam = url.searchParams.get('type');

		if (typeParam && isValidInstallSystem(typeParam)) {
			changeSystem(typeParam);
			return;
		}

		changeSystem(detectInstallSystem());
	};

	onMount(onMountInstallSystemDetect);
</script>

<HeadComponent
	data={{
		title: 'Install · p2p.kiwi',
		description:
			'p2p.kiwi install: Install p2p.kiwi via homebrew, Arch-Linux User Repository, or manually.'
	}}
/>

<div id="install" class="hero bg-base-200 min-h-screen">
	<div class="hero-content w-full max-w-full min-w-0 text-center">
		<div class="w-full max-w-md min-w-0">
			<a href="/">
				<img src="/logo.png" alt="p2p.kiwi logo" class="m-5 mx-auto w-32" />
			</a>
			<h1 class="text-5xl font-bold">Install ⚡</h1>
			<p class="py-6">Install p2p.kiwi via ...</p>
			<form method="GET" bind:this={form}>
				<select name="type" on:input={onInstallSystemChange} class="select select-bordered mb-5">
					{#each installSystems as system}
						<option value={system.value} selected={installSystem === system.value}
							>{system.name}</option
						>
					{/each}
				</select>
			</form>
			<div class={installSystem === 'linux' ? '' : 'hidden'}>
				<p class="mb-5">Linux:</p>
				<div role="alert" class="alert alert-warning mb-5">
					<span class="fa fa-exclamation-triangle mr-2"></span>
					<span
						>Arch-Linux users, <a
							class="link text-warning-content link"
							href="/install?type=archlinux"
							on:click={() => changeSystem('archlinux')}>look no further</a
						>
					</span>
				</div>
				<div class="mb-5 text-left">
					<CodeBlock lang="sh" code={`brew install --cask p2p-kiwi`} />
				</div>
				<div role="alert" class="alert alert-info mb-5">
					<span class="fa-solid fa-circle-info mr-2"></span>
					<span
						>The brew package is not maintained by <a
							class="link text-info-content link-external"
							href="https://the-dont-be-evil-company.com">us</a
						>, but by
						<a class="link text-info-content link-external" href="https://github.com/krehel"
							>Justin Krehel</a
						>(Lead Maintainer @ Homebrew); so
						<a
							class="link text-info-content link-external"
							href="https://formulae.brew.sh/cask/p2p-kiwi">inspect carefully</a
						>, before installing.</span
					>
				</div>
				<p class="mb-5">.. or download the one of the pre-built binaries here:</p>
				<ul class="list-inside list-disc text-left">
					<li>
						<a class="link link-info link-external" href={resolve('/download/linux/deb/amd64')}
							>Linux .deb (amd64)</a
						>
					</li>
					<li>
						<a class="link link-info link-external" href={resolve('/download/linux/deb/arm64')}
							>Linux .deb (arm64)</a
						>
					</li>
					<li>
						<a
							class="link link-info link-external"
							href={resolve('/download/linux/appimage/x86_64')}>Linux .AppImage (x86_64)</a
						>
					</li>
					<li>
						<a class="link link-info link-external" href={resolve('/download/linux/appimage/arm64')}
							>Linux .AppImage (arm64)</a
						>
					</li>
					<li>
						<a class="link link-info link-external" href={resolve('/download/linux/flatpak/x86_64')}
							>Linux .flatpak (x86_64)</a
						>
					</li>
					<li>
						<a
							class="link link-info link-external"
							href={resolve('/download/linux/flatpak/aarch64')}>Linux .flatpak (aarch64)</a
						>
					</li>
					<li>
						<a class="link link-info link-external" href={resolve('/download/linux/snap/amd64')}
							>Linux .snap (amd64)</a
						>
					</li>
				</ul>
				<div role="alert" class="alert alert-info mt-5">
					<span class="fa-solid fa-circle-info mr-2"></span>
					<span
						>The AppImage updates itself. The .deb, Flatpak, and snap packages do not; install a
						newer release, or let that package's store update it.</span
					>
				</div>
			</div>
			<div class={installSystem === 'macos' ? '' : 'hidden'}>
				<p class="mb-5">MacOS:</p>
				<div class="mb-5 text-left">
					<CodeBlock lang="sh" code={`brew install --cask p2p-kiwi`} />
				</div>
				<div role="alert" class="alert alert-info mb-5">
					<span class="fa-solid fa-circle-info mr-2"></span>
					<span
						>The brew package is not maintained by <a
							class="link text-info-content link-external"
							href="https://the-dont-be-evil-company.com">us</a
						>, but by
						<a class="link text-info-content link-external" href="https://github.com/krehel"
							>Justin Krehel</a
						>(Lead Maintainer @ Homebrew); so
						<a
							class="link text-info-content link-external"
							href="https://formulae.brew.sh/cask/p2p-kiwi">inspect carefully</a
						>, before installing.</span
					>
				</div>
				<p>
					.. or download the <a
						class="link link-info link-external"
						href={resolve('/(redirects)/download/macos')}>universal.dmg</a
					> manually.
				</p>
			</div>
			<div class={installSystem === 'windows' ? '' : 'hidden'}>
				<p class="mb-5">
					Download the <a
						class="link link-info link-external"
						href={resolve('/download/windows/installer')}>setup.exe</a
					> manually.
				</p>
				<div role="alert" class="alert alert-warning mb-5">
					<span class="fa fa-exclamation-triangle mr-2"></span>
					<span
						>The chocolatey package is not maintained by <a
							class="link text-warning-content link-external"
							href="https://the-dont-be-evil-company.com">us</a
						>; so
						<a
							class="link text-warning-content link-external"
							href="https://community.chocolatey.org/packages/p2p-kiwi">inspect carefully</a
						>, before installing.</span
					>
				</div>
				<p class="mb-5">
					.. or via <a class="link link-info link-external" href="https://chocolatey.org/install"
						>chocolatey</a
					>:
				</p>
				<div class="mb-5 text-left">
					<CodeBlock lang="powershell" code={`choco install p2p-kiwi`} />
				</div>
				<div role="alert" class="alert alert-warning mb-5">
					<span class="fa fa-exclamation-triangle mr-2"></span>
					<span
						><strong>Microsoft Apps Store is not recommended</strong> as of now, since
						<strong>it's really outdated</strong>
						and Microsoft is not supportive resolving the conflicts - regarding updating the store assets
						- we have with their team.</span
					>
				</div>
				<p class="mb-5">
					.. or via <a class="link link-info link-external" href={resolve('/download/windows')}
						>Microsoft Apps Store</a
					>.
				</p>
			</div>
			<div class={installSystem === 'manual' ? '' : 'hidden'}>
				<p class="mb-5">
					Download the latest release from the <a class="text-secondary" href="/download"
						>releases page</a
					>.
				</p>
			</div>
			<div class={installSystem === 'archlinux' ? '' : 'hidden'}>
				{#if archReleaseBase}
					<h2 class="mb-3 text-xl font-bold">First install: trust the signing key</h2>
					<p class="mb-3 text-left">
						Download the <a
							class="link link-info link-external"
							href={`${archReleaseBase}/p2p-kiwi-arch-signing-key.asc`}>release signing key</a
						> and inspect its fingerprint:
					</p>
					<pre
						class="border-base-300 bg-base-200 mb-5 overflow-x-auto rounded border p-4 text-left text-sm"><code
							>{archKeyDownload}</code
						></pre>
					<p class="mb-2 text-left">Expected full primary fingerprint:</p>
					<p class="mb-5 text-left"><code class="break-all">{archSigningFingerprint}</code></p>
					<p class="mb-3 text-left">
						Only proceed if the downloaded file contains exactly one primary key and its full
						fingerprint matches the value above. Add it to the pacman keyring and trust it locally:
					</p>
					<pre
						class="border-base-300 bg-base-200 mb-5 overflow-x-auto rounded border p-4 text-left text-sm"><code
							>{archKeyTrust}</code
						></pre>
					<p class="mb-5 text-left">
						Keep signature verification enabled. Set <code>RemoteFileSigLevel = Required</code>
						in the <code>[options]</code> section of <code>/etc/pacman.conf</code> if not already required.
						This one-time setup is not needed for subsequent installs with the same signing key.
					</p>
					<h2 class="mb-3 text-xl font-bold">Install signed release {archSignedReleaseTag}</h2>
					<p class="mb-5">amd64:</p>
					<pre
						class="border-base-300 bg-base-200 mb-5 overflow-x-auto rounded border p-4 text-left text-sm"><code
							>{archInstallCommand('x86_64')}</code
						></pre>
					<p class="mb-5">arm64:</p>
					<pre
						class="border-base-300 bg-base-200 mb-5 overflow-x-auto rounded border p-4 text-left text-sm"><code
							>{archInstallCommand('aarch64')}</code
						></pre>
				{:else}
					<div role="alert" class="alert alert-warning mb-5">
						<span class="fa fa-exclamation-triangle mr-2"></span>
						<span>
							No signed Arch release has been verified for this website build yet. Check the
							<a class="link" href="https://github.com/dont-be-evil-company/p2p.kiwi/releases"
								>releases page</a
							> and do not disable signature verification.
						</span>
					</div>
				{/if}
				<div role="alert" class="alert alert-info mb-5">
					<span class="fa-solid fa-circle-info mr-2"></span>
					<span>
						This package installs the udev rules for remote control. The signature verifies the Arch
						package itself; in-app updates replace a separate user-local AppImage.
					</span>
				</div>
				<p>
					The separate <a
						class="link link-info link-external"
						href="https://aur.archlinux.org/packages/p2p-kiwi-bin">p2p-kiwi-bin</a
					> AUR package is not published by us. Install only if you trust the maintainer.
				</p>
			</div>
			<p>
				<a href="/"><button class="btn btn-primary mt-8">Back home</button></a>
			</p>
		</div>
	</div>
</div>
