function escapeHtmlAttr(str) {
	return str
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function escapeHtmlText(str) {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function parseMetaAttr(meta, key) {
	if (!meta) return '';
	const regex = new RegExp(`(?:^|\\s)${key}=(?:"([^"]*)"|'([^']*)')`);
	const match = meta.match(regex);
	return match ? (match[1] ?? match[2] ?? '').trim() : '';
}

function walkTree(node) {
	if (!node || !Array.isArray(node.children)) return;

	for (let i = 0; i < node.children.length; i++) {
		const child = node.children[i];
		if (child?.type === 'code' && typeof child.lang === 'string' && child.lang.toLowerCase() === 'mermaid') {
			const chart = (child.value || '').trim();
			const title = parseMetaAttr(child.meta, 'title');
			const caption = parseMetaAttr(child.meta, 'caption');
			const headerHtml = title
				? `<div class="airdb-mermaid-header">${escapeHtmlText(title)}</div>`
				: '';
			const captionHtml = caption
				? `<figcaption class="airdb-mermaid-caption">${escapeHtmlText(caption)}</figcaption>`
				: '';
			node.children[i] = {
				type: 'html',
				value:
					`<figure class="airdb-mermaid-card not-content">` +
					headerHtml +
					`<div class="airdb-mermaid-body" data-mermaid-chart="${escapeHtmlAttr(chart)}">` +
					`<pre class="airdb-mermaid-fallback">${escapeHtmlText(chart)}</pre>` +
					`</div>` +
					captionHtml +
					`</figure>`,
			};
		} else {
			walkTree(child);
		}
	}
}

export default function remarkMermaid() {
	return (tree) => {
		walkTree(tree);
	};
}
