import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { describeLibraryImport } from '../src/utils/libraryImportSummary';
import { en } from '../src/i18n/messages/en';

describe('LibraryPanel accessibility', () => {
  it('leaves the mobile library the way its sibling tabs are left', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    // Library, Tree and Review are all tabs in the mobile shell, reached and
    // left the same way; Library alone used a dismiss cross for it. It shares
    // RightPanel's back-button classes so the two headers cannot drift.
    expect(source).toContain('className="mobile-panel-back h-11 min-h-11 min-w-11 shrink-0');
    expect(source).toContain(`<span className="mobile-panel-back-label text-sm font-medium">{t('library.board')}</span>`);
    expect(source).toContain("aria-label={t('library.backToBoard')}");
    // Docked on desktop it is a panel being closed, so the cross stays there.
    expect(source).toContain("aria-label={t('library.close')}");
    expect(source).toContain("showCloseButtonOnDesktop ? '' : 'lg:hidden',");
  });

  it('keeps the back button a full touch target once it loses its label', () => {
    const library = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    const rightPanel = readFileSync('src/components/layout/RightPanel.tsx', 'utf8');
    const css = readFileSync('src/index.css', 'utf8');

    // The tree tab drops the "Board" word and tightens the padding, which left
    // the button 36px wide. min-w-11 holds the 44px floor either way.
    expect(css).toContain("[data-mobile-panel-tab='tree'] .mobile-panel-back-label");
    expect(library).toContain('h-11 min-h-11 min-w-11');
    expect(rightPanel).toContain('h-11 min-h-11 min-w-11');
  });

  it('opens a first-run library on its contents, not on a closed folder', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    // The shipped library is one folder holding every game, and nothing is
    // expanded until someone expands it, so the panel opened on a search box
    // over empty space. Expand top-level folders the first time, and only
    // when leaving them closed would show no files at all.
    expect(source).toContain('const [hadStoredFolderExpansion] = useState(');
    expect(source).toContain('if (!hadStoredFolderExpansion) {');
    expect(source).toContain(
      'const hasVisibleFile = loaded.some((item) => !isFolder(item) && item.parentId === null);'
    );
    expect(source).toContain('if (topLevelFolderIds.length > 0) setExpandedFolderIds(new Set(topLevelFolderIds));');
    // A stored preference — including a deliberately empty one — always wins.
    expect(source).toContain("const LIBRARY_FOLDERS_EXPANDED_STORAGE_KEY = 'web-katrain:library_folders_expanded:v1';");
  });

  it('names toolbar form controls explicitly', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    expect(source).toContain("aria-label={t('library.search')}");
    expect(source).toContain("aria-label={t('library.clearSearch')}");
    expect(source).toContain('data-library-search="true"');
    expect(source).toContain("aria-label={t('library.sort.label')}");
    expect(source).toContain("aria-label={t('library.moveSelectedTo')}");
  });

  it('names compact library row and folder navigation actions', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    const rowActionLabels = [
      'selectFileLabel',
      'duplicateFileLabel',
      'downloadFileLabel',
      'renameFileLabel',
      'deleteFileLabel',
      'toggleFolderLabel',
      'selectFolderLabel',
      'duplicateFolderLabel',
      'exportFolderLabel',
      'renameFolderLabel',
      'deleteFolderLabel',
      'moreFolderActionsLabel',
    ];

    for (const label of rowActionLabels) {
      expect(source).toContain(`aria-label={${label}}`);
    }

    expect(source).toContain('aria-haspopup="menu"');

    expect(source).toContain("aria-label={t('library.parentFolder')}");
    expect(source).toContain("aria-label={t('library.rootFolder')}");
    expect(source).toContain("title={activeFolderId ? t('library.rootFolder') : t('library.atRoot')}");
    expect(source.match(/disabled=\{!activeFolderId\}/g) ?? []).toHaveLength(2);
    expect(source).toContain("aria-label={t('library.openFolder', { name: crumb.name })}");
    expect(source).toContain("aria-label={t('library.moveSelected')}");

    const rowButtonBlocks = source.match(/<button[\s\S]*?library-tree-node-(?:action|select|arrow)[\s\S]*?<\/button>/g) ?? [];
    expect(rowButtonBlocks.length).toBeGreaterThan(0);
    for (const block of rowButtonBlocks) {
      expect(block).toContain('aria-label=');
    }
  });

  it('keeps desktop library row controls above the WCAG target-size floor', () => {
    const styles = readFileSync('src/index.css', 'utf8');

    expect(styles).toMatch(/\.library-tree-node-action \{[\s\S]*?width: 24px;[\s\S]*?height: 24px;/);
    expect(styles).toMatch(/\.library-tree-node-select \{[\s\S]*?width: 24px;[\s\S]*?height: 24px;/);
  });

  it('removes the collapsed desktop library from focus and pointer audits', () => {
    const dashboard = readFileSync('src/components/dashboard/DesktopDashboard.tsx', 'utf8');
    const styles = readFileSync('src/components/dashboard/dashboard.css', 'utf8');

    expect(dashboard).toContain('aria-hidden={!libraryOpen}');
    expect(dashboard).toContain('inert={!libraryOpen}');
    expect(styles).toMatch(/\.wk-dashboard\[data-library="closed"\] \.library \{\s*visibility: hidden;/);
  });

  it('keeps infrequent library maintenance actions in one keyboard-accessible menu', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    expect(source).toContain("aria-label={t('library.header.more')}");
    expect(source).toContain('aria-expanded={headerMenuOpen}');
    expect(source).toContain('onKeyDown={handleHeaderMenuKeyDown}');
    expect(source).toContain("> {t('library.header.exportZip')}");
    expect(source).toContain("> {t('library.header.syncOgs')}");
    expect(source).toContain("> {t('library.header.downloadBackup')}");
    expect(source).toContain("> {t('library.header.restoreBackup')}");
    expect(source).toContain("> {t('library.header.clear')}");
    expect(source).not.toContain('library-header-secondary-action');
  });

  it('provides true touch-sized mobile library controls', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    const styles = readFileSync('src/index.css', 'utf8');

    expect(source).toContain('data-library-toolbar="true"');
    expect(source).toContain('className="library-select-all h-6 w-6');
    expect(source).toContain('library-breadcrumb-button shrink-0');
    expect(source.match(/library-header-collapsible-action/g) ?? []).toHaveLength(2);
    expect(source).toContain("<FaPlus size={12} /> {t('library.header.createFolder')}");
    expect(source).toContain("<FaFolderOpen size={12} /> {t('library.header.importFiles')}");
    expect(source).toContain("maxHeight: isMobile");
    expect(source).toContain("var(--mobile-tabbar-height)");
    // Both menus close on resize -- the header menu through a local closer,
    // since a bare `close` there is window.close.
    expect(source.match(/window\.addEventListener\('resize', close\)/g) ?? []).toHaveLength(1);
    expect(source).toContain("window.addEventListener('resize', closeMenu);");
    expect(styles).toMatch(/\.library-context-menu \{[\s\S]*overflow-y: auto;[\s\S]*overscroll-behavior: contain;/);
    expect(styles).toContain(".library-tree-node[data-library-row='folder'] .library-tree-node-more");
    expect(styles).toContain('grid-template-columns: 44px 44px 16px minmax(0, 1fr) auto 44px;');
    expect(styles).toMatch(/@media \(max-width: 1023px\)[\s\S]*\[data-library-toolbar='true'\] input\[type='search'\],[\s\S]*\.library-breadcrumb-button \{[\s\S]*min-height: 44px;/);
    expect(styles).toMatch(/\[data-library-toolbar='true'\] \.library-select-all \{[\s\S]*min-width: 44px;[\s\S]*width: 44px;[\s\S]*height: 44px;/);
    expect(source).toContain("'library-panel ui-panel border-r flex flex-col overflow-x-hidden relative'");
    expect(styles).toMatch(/\.library-panel \{[\s\S]*container-type: inline-size;/);
    expect(styles).toMatch(/@container \(max-width: 430px\)[\s\S]*\.library-panel \.library-header-collapsible-action \{[\s\S]*display: none;/);
  });

  it('gives a hover-less pointer the row menu at any width', () => {
    const css = readFileSync('src/index.css', 'utf8');
    const marker = "@media (max-width: 1023px), (max-height: 499px), (hover: none) {";
    const start = css.indexOf(marker);
    expect(start).toBeGreaterThan(-1);

    // A row's actions are revealed by hover, with a ⋯ menu standing in where
    // there is no hover. Keyed on the viewport alone, and with the desktop
    // shell starting at 1024px, a tablet-sized touchscreen got neither:
    // measured under emulated `hover: none` at 1366x1024, the ⋯ was
    // display:none and the actions were a zero-width, zero-opacity group, so
    // rename/duplicate/export/delete had no target at all.
    let depth = 0;
    let end = css.indexOf('{', start);
    for (let i = end; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') { depth -= 1; if (depth === 0) { end = i; break; } }
    }
    const block = css.slice(start, end);
    expect(block).toContain(".library-tree-node[data-library-row='folder'] .library-tree-node-more {");
    expect(block).toContain('display: inline-flex;');
    expect(block).toContain(".library-tree-node[data-library-row='folder'] .library-tree-node-actions {");

    // And the touch row layout lives in exactly one place — it was moved into
    // this query rather than copied, so the two conditions cannot drift apart.
    expect(css.match(/grid-template-columns: 44px 44px 16px minmax\(0, 1fr\) auto 44px;/g) ?? [])
      .toHaveLength(1);
  });

  it('keeps the library list open without repeating its workspace title', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    // The panel bar names the workspace in both shells, and the list is the
    // only section under it, so a second "Library" heading was a row of
    // duplicate label whose collapse control only blanked the panel.
    expect(source).toContain('open: true');
    expect(source).toContain('hideHeader: true');
    expect(source).not.toContain('listOpen');
    // The header's leading control keeps a 44px touch target on mobile and the
    // desktop panel's smaller square when docked.
    expect(source).toContain("className=\"mobile-panel-back h-11 min-h-11 min-w-11 shrink-0");
    expect(source).toContain("'h-9 w-9',");
  });

  it('keeps selection exit beside the selection count instead of adding a toolbar row', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    const selectionSummaryIndex = source.indexOf("'library.itemsShown");
    const clearSelectionIndex = source.indexOf("aria-label={t('library.clearSelection')}");

    expect(selectionSummaryIndex).toBeGreaterThan(-1);
    expect(clearSelectionIndex).toBeGreaterThan(selectionSummaryIndex);
    expect(source.match(/aria-label=\{t\('library\.clearSelection'\)\}/g) ?? []).toHaveLength(1);
  });

  it('carries the folder trail on the toolbar row rather than a band of its own', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');
    const toolbarIndex = source.indexOf('<div className="panel-toolbar">');
    const breadcrumbsIndex = source.indexOf('className="library-breadcrumbs');
    const summaryIndex = source.indexOf("'library.itemsShown");

    // The trail sat under a toolbar row that was empty between the root button
    // and the item count — 26px of phone panel for one short line.
    expect(breadcrumbsIndex).toBeGreaterThan(toolbarIndex);
    expect(breadcrumbsIndex).toBeLessThan(summaryIndex);
    expect(source).not.toContain('library-breadcrumbs px-3 py-1');
  });

  it('sanitizes folder download names with the shared filename guard', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    expect(source).toContain("import { stripUnsafeFilenameControls } from '../utils/filename';");
    expect(source).toContain('stripUnsafeFilenameControls(name)');
  });

  it('validates direct SGF file imports before storing them', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    expect(source).toContain("import { assertValidLibrarySgfImport } from '../utils/libraryImportValidation';");
    expect(source).toContain('assertValidLibrarySgfImport(text);');
    expect(source).toContain('skippedInvalidSgfFiles += 1;');

    // The wording moved into describeLibraryImport when every import outcome
    // was gathered there. What matters is that an invalid file is still named
    // both when it is the only thing dropped and when others came in with it.
    const report = (over: Record<string, number>) =>
      describeLibraryImport({
        importedEntries: 0,
        importedFiles: 0,
        openedPhotoBoard: false,
        skippedUnsupportedPhotoImages: 0,
        skippedOversizedSgfFiles: 0,
        skippedInvalidSgfFiles: 0,
        unreadableFiles: 0,
        ...over,
      });
    expect(report({ skippedInvalidSgfFiles: 1 }).message).toBe('No valid games were imported.');
    expect(report({ importedEntries: 2, importedFiles: 2, skippedInvalidSgfFiles: 1 }).message).toContain(
      'invalid game file'
    );
  });

  it('warns about irreversible Library deletion and initially focuses Cancel', () => {
    const source = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    // Selection scope is covered by hierarchy data tests and native browser
    // confirmation checks, independently of the traversal implementation.
    expect(source).toContain("t.plural('library.confirm.deleteSelected'");
    expect(en['library.confirm.deleteSelected.other']).toContain('This cannot be undone.');
    expect(source).not.toContain('Delete ${visibleSelectedIds.size} item(s) from Library?');
    // Cancel takes the focus, not the destructive action. Asserted by intent
    // rather than by its spelling: this used to read `autoFocus`, which is
    // applied during commit -- before any effect -- so the dialog's focus hook
    // recorded Cancel as the element to restore to and the restore silently did
    // nothing. Routing the same placement through `initialFocusRef` fixed that,
    // and pinning the old spelling failed on the change that made it better.
    const confirmDialog = source.slice(source.indexOf('const LibraryConfirmDialog'));
    expect(confirmDialog).toContain('initialFocusRef: cancelRef');
    expect(confirmDialog).toMatch(/onClick=\{onClose\} ref=\{cancelRef\}[\s\S]{0,40}common\.cancel/);
  });


  it('lets the game list fill the panel instead of stopping at a fixed height', () => {
    const css = readFileSync('src/index.css', 'utf8');
    const panel = readFileSync('src/components/LibraryPanel.tsx', 'utf8');

    // Measured with 128 games at 1440x900: the old 240px cap showed seven rows
    // and left about 410px of the panel empty, so everything past the seventh
    // sat behind a scroll of a 231px window. Sizing to the viewport gives 611px
    // there and still falls back to 240px on the shortest desktop window.
    expect(css).toContain('max-height: max(240px, calc(100dvh - 280px));');
    // Only the desktop branch uses it; mobile already sizes itself this way.
    expect(panel).toContain("isMobile ? 'max-h-[calc(100dvh-220px)]' : 'panel-compact-list'");
  });
});
