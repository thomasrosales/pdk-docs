import { createSignal, createResource, createEffect, createMemo, For, Show, on } from 'solid-js';
import { api } from './api.js';
import './index.css';

// ── Global navigation state ───────────────────────────────────────────────────
const [pdk, setPdk] = createSignal(null);
const [version, setVersion] = createSignal(null);
const [currentPath, setCurrentPath] = createSignal('index.html');

// Test hook — lets Playwright navigate to any page path directly
if (import.meta.env.DEV) {
  window.__pdk_navigate = (path) => setCurrentPath(path);
}

// ── Path utilities ────────────────────────────────────────────────────────────
function resolvePath(basePath, href) {
  const [hrefPath] = href.split('#');
  if (!hrefPath) return null;
  if (hrefPath.startsWith('http') || hrefPath.startsWith('//')) return null;
  const baseDir = basePath.split('/').slice(0, -1).join('/');
  const combined = baseDir ? `${baseDir}/${hrefPath}` : hrefPath;
  const resolved = [];
  for (const seg of combined.split('/')) {
    if (seg === '..') resolved.pop();
    else if (seg !== '.') resolved.push(seg);
  }
  return resolved.join('/');
}

function rewriteImages(html, images) {
  if (!images?.length) return html;
  let result = html;
  for (const img of images) {
    const pattern = img.src_path
      // Exact match on the stored src attribute (most reliable)
      ? img.src_path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // Fallback: match any path ending with the stored filename
      : `[^"]*${img.filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
    result = result.replace(
      new RegExp(`src="${pattern}"`, 'g'),
      `src="/images/${img.file_hash}"`
    );
  }
  return result;
}

function rewriteDownloadLinks(html, images) {
  if (!images?.length) return html;
  let result = html;
  for (const img of images) {
    for (const dl of (img.downloads ?? [])) {
      const escaped = dl.filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(
        new RegExp(`href="[^"]*_downloads/[^"]*/${escaped}"`, 'g'),
        `href="/downloads/${dl.file_hash}" download="${dl.filename}"`
      );
    }
  }
  return result;
}

function pageBreadcrumbs(page) {
  if (!page?.breadcrumb) return [];
  try {
    return JSON.parse(page.breadcrumb).filter(c => c !== 'View page source');
  } catch { return []; }
}

// ── Flatten nav tree depth-first → ordered page sequence ─────────────────────
function flattenNav(flatItems) {
  const tree = buildTree(flatItems);
  const result = [];
  // Always start with Home
  result.push({ label: 'Home', relative_path: 'index.html' });
  function walk(nodes) {
    for (const node of nodes) {
      if (node.relative_path && node.relative_path !== 'index.html') {
        result.push({ label: node.label, relative_path: node.relative_path });
      }
      if (node.children?.length) walk(node.children);
    }
  }
  walk(tree);
  return result;
}

// ── Build tree from flat nav list ─────────────────────────────────────────────
function buildTree(flatItems) {
  if (!flatItems?.length) return [];
  const byId = {};
  for (const item of flatItems) {
    byId[item.id] = { ...item, children: [] };
  }
  const roots = [];
  for (const item of flatItems) {
    if (item.parent_id && byId[item.parent_id]) {
      byId[item.parent_id].children.push(byId[item.id]);
    } else {
      roots.push(byId[item.id]);
    }
  }
  // Sort children by position
  const sort = (nodes) => {
    nodes.sort((a, b) => a.position - b.position);
    nodes.forEach(n => sort(n.children));
    return nodes;
  };
  return sort(roots);
}

// Returns a Set of all relative_paths that are ancestors of currentPath
function getAncestorPaths(flatItems, currentPath) {
  const set = new Set();
  if (!flatItems?.length) return set;
  // Find the item matching currentPath
  const current = flatItems.find(i => i.relative_path === currentPath);
  if (!current) return set;
  // Walk up via parent_id
  const byId = Object.fromEntries(flatItems.map(i => [i.id, i]));
  let node = byId[current.parent_id];
  while (node) {
    set.add(node.relative_path);
    node = byId[node.parent_id];
  }
  return set;
}

// ── Nav tree node (recursive) ─────────────────────────────────────────────────
function NavNode(props) {
  const hasChildren = () => props.node.children?.length > 0;
  const isActive = () => props.node.relative_path === currentPath();
  const isAncestor = () => props.ancestorPaths.has(props.node.relative_path);

  // Expand if this node is on the path to current page, or is the current page
  const [open, setOpen] = createSignal(false);

  // Auto-expand when ancestors change
  createEffect(() => {
    setOpen(isActive() || isAncestor());
  });

  const indent = props.depth * 12;

  return (
    <div>
      <button
        class={`nav-item${isActive() ? ' active' : ''}${isAncestor() ? ' ancestor' : ''}`}
        style={{ 'padding-left': `${12 + indent}px` }}
        onClick={() => {
          if (props.node.relative_path) {
            setCurrentPath(props.node.relative_path);
          }
          if (hasChildren()) setOpen(o => !o);
        }}
      >
        <Show when={hasChildren()}>
          <span class={`nav-arrow${open() ? ' open' : ''}`}>▶</span>
        </Show>
        <span class={hasChildren() ? '' : 'nav-leaf-indent'}>{props.node.label}</span>
      </button>

      <Show when={hasChildren() && open()}>
        <div class="nav-children">
          <For each={props.node.children}>
            {child => (
              <NavNode
                node={child}
                depth={props.depth + 1}
                ancestorPaths={props.ancestorPaths}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

// ── Sidebar ───────────────────────────────────────────────────────────────────
function Sidebar(props) {
  const tree = () => buildTree(props.navItems());
  const ancestorPaths = () => getAncestorPaths(props.navItems(), currentPath());
  const versions = () => props.versions() ?? [];

  return (
    <nav class="sidebar">
      <div class="sidebar-header">
        <div class="sidebar-logo" onClick={() => setCurrentPath('index.html')}>
          {pdk()?.name ?? 'PDK Docs'}
        </div>
        <div class="sidebar-version">
          {version()?.version_tag?.replace(/_/g, '.') ?? ''}
        </div>
      </div>

      <Show when={versions().length > 1}>
        <div class="version-tabs">
          <For each={versions()}>
            {v => (
              <button
                class={`version-tab${version()?.id === v.id ? ' active' : ''}`}
                onClick={() => { setVersion(v); setCurrentPath('index.html'); }}
              >
                {v.version_tag.replace(/_/g, '.')}
              </button>
            )}
          </For>
        </div>
      </Show>

      <div class="sidebar-nav">
        {/* Home link always present */}
        <button
          class={`nav-item${currentPath() === 'index.html' ? ' active' : ''}`}
          style={{ 'padding-left': '12px' }}
          onClick={() => setCurrentPath('index.html')}
        >
          <span class="nav-leaf-indent">Home</span>
        </button>

        <For each={tree()}>
          {node => (
            <NavNode node={node} depth={0} ancestorPaths={ancestorPaths()} />
          )}
        </For>
      </div>
    </nav>
  );
}

// ── Breadcrumbs ───────────────────────────────────────────────────────────────
function TopBar(props) {
  const crumbs = () => pageBreadcrumbs(props.page);
  return (
    <div class="topbar">
      <span class="breadcrumb-link" onClick={() => setCurrentPath('index.html')}>Home</span>
      <For each={crumbs()}>
        {(label, i) => (
          <>
            <span class="breadcrumb-sep">›</span>
            <Show
              when={i() < crumbs().length - 1}
              fallback={<span class="breadcrumb-current">{label}</span>}
            >
              <span class="breadcrumb-current">{label}</span>
            </Show>
          </>
        )}
      </For>
    </div>
  );
}

// ── Prev / Next footer ────────────────────────────────────────────────────────
function PageNav(props) {
  const seq = () => flattenNav(props.navItems ?? []);
  const idx = () => seq().findIndex(p => p.relative_path === currentPath());
  const prev = () => idx() > 0 ? seq()[idx() - 1] : null;
  const next = () => idx() !== -1 && idx() < seq().length - 1 ? seq()[idx() + 1] : null;

  return (
    <Show when={prev() || next()}>
      <div class="page-nav">
        <div class="page-nav-prev">
          <Show when={prev()}>
            <button class="page-nav-btn" onClick={() => setCurrentPath(prev().relative_path)}>
              <span class="page-nav-arrow">←</span>
              <span class="page-nav-label">
                <span class="page-nav-hint">Previous</span>
                <span class="page-nav-title">{prev().label}</span>
              </span>
            </button>
          </Show>
        </div>
        <div class="page-nav-next">
          <Show when={next()}>
            <button class="page-nav-btn" onClick={() => setCurrentPath(next().relative_path)}>
              <span class="page-nav-label">
                <span class="page-nav-hint">Next</span>
                <span class="page-nav-title">{next().label}</span>
              </span>
              <span class="page-nav-arrow">→</span>
            </button>
          </Show>
        </div>
      </div>
    </Show>
  );
}

// ── Page renderer ─────────────────────────────────────────────────────────────
function PageRenderer(props) {
  let contentRef;

  createEffect(on(
    () => props.page,
    (page) => {
      if (!page || !contentRef) return;
      queueMicrotask(() => {
        // Add copy button to every code block
        contentRef.querySelectorAll('div.highlight').forEach(block => {
          if (block.closest('[class*="highlight-none"]')) return;
          if (block.querySelector('.copy-btn')) return; // already added

          const btn = document.createElement('button');
          btn.className = 'copy-btn';
          btn.textContent = 'Copy';
          btn.addEventListener('click', () => {
            const pre = block.querySelector('pre');
            const text = pre ? (pre.innerText ?? pre.textContent ?? '') : '';
            navigator.clipboard.writeText(text.trimEnd()).then(() => {
              btn.textContent = 'Copied!';
              btn.classList.add('copied');
              setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
            });
          });

          block.style.position = 'relative';
          block.appendChild(btn);
        });

        // Intercept internal link clicks
        contentRef.querySelectorAll('a[href]').forEach(link => {
          const href = link.getAttribute('href');
          if (!href || href.startsWith('http') || href.startsWith('//') || href.startsWith('mailto:')) return;
          // Download links (already rewritten to /downloads/<hash>) — let the browser handle them
          if (link.hasAttribute('download')) return;
          const [hrefPath, hrefAnchor] = href.split('#');
          if (!hrefPath) return;
          link.addEventListener('click', (e) => {
            e.preventDefault();
            const resolved = resolvePath(page.relative_path, href);
            if (resolved?.endsWith('.html')) {
              setCurrentPath(resolved);
              // Scroll to anchor after page renders
              if (hrefAnchor) {
                setTimeout(() => {
                  document.getElementById(hrefAnchor)?.scrollIntoView({ behavior: 'smooth' });
                }, 150);
              }
            }
          });
        });
      });
    }
  ));

  const html = () => {
    const images = props.page?.images;
    return rewriteDownloadLinks(rewriteImages(props.page?.html_content ?? '', images), images);
  };

  return (
    <div class="content">
      <TopBar page={props.page} />
      <div class="html-render" ref={contentRef} innerHTML={html()} />
      <PageNav navItems={props.navItems} />
    </div>
  );
}

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  const [pdks] = createResource(api.listPdks);

  createEffect(() => {
    const list = pdks();
    if (list?.length && !pdk()) setPdk(list[0]);
  });

  const [versions] = createResource(
    () => pdk()?.name,
    name => name ? api.listVersions(name) : Promise.resolve([])
  );

  createEffect(() => {
    const list = versions();
    if (list?.length && !version()) setVersion(list[list.length - 1]);
  });

  const [navItems] = createResource(
    () => version() ? `${pdk()?.name}__${version()?.version_tag}` : null,
    () => pdk() && version() ? api.getNav(pdk().name, version().version_tag) : Promise.resolve([])
  );

  const [page] = createResource(
    () => version() ? `${pdk()?.name}__${version()?.version_tag}__${currentPath()}` : null,
    () => {
      if (!pdk() || !version()) return Promise.resolve(null);
      return api.getPageByPath(pdk().name, version().version_tag, currentPath()).catch(() => null);
    }
  );

  return (
    <div class="layout">
      <Sidebar navItems={navItems} versions={versions} />
      <main class="main">
        <Show when={page.loading}>
          <div class="topbar" />
          <div class="content"><div class="loading">Loading…</div></div>
        </Show>
        <Show when={!page.loading && page()}>
          <PageRenderer page={page()} navItems={navItems()} />
        </Show>
        <Show when={!page.loading && !page() && version()}>
          <div class="content">
            <div class="error-box">Page not found: {currentPath()}</div>
          </div>
        </Show>
      </main>
    </div>
  );
}
