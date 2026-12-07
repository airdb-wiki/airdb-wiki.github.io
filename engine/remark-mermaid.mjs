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

function walkTree(node) {
	if (!node || !Array.isArray(node.children)) return;

	for (let i = 0; i < node.children.length; i++) {
		const child = node.children[i];
		if (child?.type === 'code' && typeof child.lang === 'string' && child.lang.toLowerCase() === 'mermaid') {
			const chart = (child.value || '').trim();
			node.children[i] = {
				type: 'html',
				value:
					`<figure class="airdb-mermaid-card not-content">` +
					`<div class="airdb-mermaid-body" data-mermaid-chart="${escapeHtmlAttr(chart)}">` +
					`<pre class="airdb-mermaid-fallback">${escapeHtmlText(chart)}</pre>` +
					`</div>` +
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
