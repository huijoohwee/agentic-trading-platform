import { downloadRecordView, recordFormats } from '../owners/gateway/transfer/record-export.mjs';
import { DATA_VIEW_BROWSER_LIMITS, mountDataView, mountRecordViewToolbar } from '../owners/base/packages/views-react/dist/browser-data-view.js';
import { enhanceSelects } from '../owners/design/site/native-select.js';

const cssUrl = new URL('../owners/base/packages/views-react/dist/browser-data-view.css', import.meta.url);

export function mountCoverageRecords(host, inventory, node, config, inspect) {
  const { columns: fields, rowDimension, groupDimension, plural, singular, title } = config;
  const labelFor = id => fields.find(field => field.id === id).name;
  const rows = inventory.map((row, index) => ({ ...row, recordId: config.id + '-' + index }));
  const distinct = key => [...new Set(rows.map(row => row[key]))].sort();
  const groups = distinct(groupDimension), dimensions = distinct(rowDimension);
  const root = node('div'), evidence = node('section');
  root.id = config.id + '-views'; root.className = 'coverage-record-views';
  evidence.setAttribute('aria-label', 'Selected ' + singular + ' evidence');
  const shadow = root.attachShadow({ mode: 'open' });
  const css = node('link'); css.rel = 'stylesheet'; css.href = cssUrl.href;
  const localStyle = node('link'); localStyle.rel = 'stylesheet'; localStyle.href = new URL('../journal.css', import.meta.url);
  const toolbarHost = node('div'), content = node('div');
  content.className = 'route-record-content';
  const theme = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    root.dataset.theme = theme.matches ? 'dark' : 'light';
    if (theme.matches) root.dataset.darkVariant = 'black';
    else delete root.dataset.darkVariant;
  }
  applyTheme(); theme.addEventListener('change', applyTheme);

  function control(label, input) {
    const field = node('label', label); input.classList.add('agentic-form-control'); input.setAttribute('aria-label', label); field.append(input); return field;
  }
  function select(values) {
    const input = node('select');
    for (const value of ['All', ...values]) input.append(node('option', value));
    return input;
  }
  const search = node('input'); search.type = 'search';
  const dimensionFilter = select(dimensions), groupFilter = select(groups);
  let relatedDimensions, relatedOption;
  const searchPanel = node('div'), filterPanel = node('div');
  searchPanel.className = filterPanel.className = 'route-query-controls';
  searchPanel.hidden = filterPanel.hidden = true;
  searchPanel.append(control(fields[0].name, search)); filterPanel.append(control(labelFor(rowDimension), dimensionFilter), control(labelFor(groupDimension), groupFilter));
  const measure = node('select'), measurePanel = node('div');
  measurePanel.className = 'route-query-controls'; measurePanel.hidden = true;
  if (config.measure) {
    measure.append(node('option', title), node('option', config.measure.label));
    measurePanel.append(control('Count', measure));
    measure.addEventListener('change', () => render());
  }
  shadow.append(css, localStyle, toolbarHost, searchPanel, filterPanel, measurePanel, content);
  host.append(root, evidence);
  const dropdowns = enhanceSelects(shadow);
  let layout = config.layout ?? 'table', orientation = 'rows', sorted = false, selected, toolbar, matches = rows;
  const views = [];

  function showEvidence(row) {
    selected = row;
    evidence.replaceChildren();
    if (selected) inspect(selected, evidence);
  }
  function selectRecord(id) {
    showEvidence(matches.find(row => row.recordId === id));
    if (selected) config.onSelect?.(selected);
    if (layout === 'table') render();
  }
  function matrixState() {
    const activeGroups = groups.filter(value => matches.some(row => row[groupDimension] === value));
    const kinds = dimensions.filter(kind => matches.some(row => row[rowDimension] === kind));
    const count = config.measure && measure.selectedIndex === 1 ? config.measure.count : group => group.length;
    const records = [...kinds, 'Total'].map((kind, index) => {
      const group = index === kinds.length ? matches : matches.filter(row => row[rowDimension] === kind);
      return { id: 'row-' + index, cells: [kind, ...activeGroups.map(value => String(count(group.filter(row => row[groupDimension] === value)))), String(count(group))] };
    });
    const columns = [labelFor(rowDimension), ...activeGroups, 'Total'].map((name, index) => ({ name, id: 'column-' + index, kind: index ? 'number' : 'text' }));
    return { layout, columns, rows: records, orientation, ariaLabel: title + ' counts',
      onOrientationChange(value) { orientation = value; render(); } };
  }
  function viewStates(revealSelection) {
    if (layout === 'multiDimensional') return [matrixState()];
    const tableView = layout === 'table';
    const label = tableView ? title + ' table' : title + ' by ' + labelFor(groupDimension).toLowerCase();
    const { rows: rowLimit, payloadBytes } = DATA_VIEW_BROWSER_LIMITS;
    const columnSize = JSON.stringify(fields).length;
    const batches = [[]];
    let size = columnSize;
    for (const row of matches) {
      const record = { id: row.recordId, cells: fields.map(field => String(row[field.id] ?? '')) };
      const cost = JSON.stringify(record).length;
      if (batches.at(-1).length === rowLimit || size + cost > payloadBytes) {
        batches.push([]);
        size = columnSize;
      }
      batches.at(-1).push(record);
      size += cost;
    }
    // Oversized inventories use adjacent Base views in the same scroll flow.
    return batches.map((records, index) => {
      const selectedRowId = records.some(row => row.id === selected?.recordId) ? selected.recordId : null;
      return { layout, wrapText: tableView, columns: fields, rows: records,
        ariaLabel: batches.length > 1 ? label + ' (' + (index + 1) + ' of ' + batches.length + ')' : label,
        onActivateRow: selectRecord,
        ...(tableView ? { selectedRowId, revealSelection: Boolean(selectedRowId && revealSelection) } : { groupByColumnId: groupDimension }) };
    });
  }
  function exportData() {
    if (layout === 'multiDimensional') {
      const matrix = matrixState();
      return { name: title + '-matrix', columns: matrix.columns, orientation,
        rows: matrix.rows.map(row => ({ cells: row.cells.map((value, i) => i ? Number(value) : value) })) };
    }
    const columns = config.exportColumns ?? fields;
    return { name: title, columns, rows: matches.map(row => ({ cells: columns.map(field => row[field.id] ?? null) })) };
  }
  const exports = config.exportable ? Object.entries(recordFormats).map(([format, { label }]) => ({
    id: format, label, invoke: () => downloadRecordView(host.ownerDocument, exportData(), format),
  })) : undefined;
  function toggle(panel, input) {
    panel.hidden = !panel.hidden;
    refreshToolbar();
    if (!panel.hidden) input.focus();
  }
  function refreshToolbar() {
    const count = matches.length;
    const status = count ? count + ' matching ' + (count === 1 ? singular : plural) : 'No matching ' + plural;
    const actions = [
      { id: 'search', label: 'Search ' + plural, pressed: !searchPanel.hidden, invoke: () => toggle(searchPanel, search) },
      { id: 'filter', label: 'Filter ' + plural, pressed: !filterPanel.hidden, invoke: () => toggle(filterPanel, dimensionFilter) },
    ];
    if (layout !== 'multiDimensional') actions.push({ id: 'sort', label: 'Sort by ' + fields[0].name.toLowerCase(), pressed: sorted,
      invoke() { sorted = !sorted; applyFilters(); } });
    const state = { layout, status, actions, exports, label: title + ' views',
      onLayoutChange(value) { layout = value; content.scrollTo(0, 0); showEvidence(null); render(); } };
    if (toolbar) toolbar.update(state); else toolbar = mountRecordViewToolbar(toolbarHost, state);
  }
  function render(revealSelection = false) {
    refreshToolbar();
    measurePanel.hidden = !config.measure || layout !== 'multiDimensional';
    content.dataset.layout = layout;
    const states = matches.length ? viewStates(revealSelection) : [];
    while (views.length > states.length) {
      const view = views.pop();
      view.handle.destroy();
      view.element.remove();
    }
    for (const [index, state] of states.entries()) {
      if (views[index]) views[index].handle.update(state);
      else {
        const element = node('div');
        content.append(element);
        views.push({ element, handle: mountDataView(element, state) });
      }
    }
    dropdowns.refresh();
  }
  function filterRows() {
    const related = relatedOption && dimensionFilter.selectedOptions[0] === relatedOption;
    config.onDimension?.(related ? 'All' : dimensionFilter.value);
    const term = search.value.trim().toLowerCase();
    matches = rows.filter(row => (related ? relatedDimensions.has(row[rowDimension]) : dimensionFilter.selectedIndex === 0 || row[rowDimension] === dimensionFilter.value) &&
      (groupFilter.selectedIndex === 0 || row[groupDimension] === groupFilter.value) && fields.some(field => String(row[field.id] ?? '').toLowerCase().includes(term)));
    if (sorted) matches.sort((a, b) => a.label.localeCompare(b.label, 'en'));
  }
  function applyFilters() {
    filterRows(); content.scrollTo(0, 0); showEvidence(null); render();
  }
  search.addEventListener('input', applyFilters);
  for (const control of [dimensionFilter, groupFilter]) control.addEventListener('change', applyFilters);
  render();
  // A relationship opens the exact record even when a different layout or filter is active.
  function showRelated(values) {
    relatedOption?.remove();
    relatedOption = undefined;
    relatedDimensions = new Set(values);
    if (values.length === 1 && dimensions.includes(values[0])) {
      dimensionFilter.value = values[0];
    } else {
      relatedOption = node('option', 'Related ' + labelFor(rowDimension).toLowerCase() + ' records');
      dimensionFilter.append(relatedOption);
      relatedOption.selected = true;
    }
    search.value = ''; groupFilter.value = 'All'; layout = 'table';
    applyFilters();
  }
  return { showRelated, destroy() {
    theme.removeEventListener('change', applyTheme);
    dropdowns.destroy();
    for (const view of views) view.handle.destroy();
    toolbar?.destroy(); root.remove(); evidence.remove();
  }, open({ key, dimension }) {
    const row = key === undefined ? null : rows.find(item => config.key(item) === key);
    if ((key !== undefined && !row) || (dimension !== undefined && !dimensions.includes(dimension)) ||
        (row && dimension !== undefined && row[rowDimension] !== dimension)) return false;
    if (dimension !== undefined) {
      dimensionFilter.value = dimension; groupFilter.value = 'All'; search.value = ''; filterPanel.hidden = false;
    } else if (!matches.includes(row)) {
      if (dimensionFilter.value !== row[rowDimension]) dimensionFilter.value = 'All';
      if (groupFilter.value !== row[groupDimension]) groupFilter.value = 'All';
      if (!fields.some(f => String(row[f.id] ?? '').toLowerCase().includes(search.value.trim().toLowerCase()))) search.value = '';
    }
    layout = 'table'; filterRows();
    if (row && !matches.includes(row)) return false;
    showEvidence(row); render(Boolean(row));
    if (!row) {
      const heading = host.querySelector('h4'); heading.tabIndex = -1;
      heading.focus({ preventScroll: true }); heading.scrollIntoView({ block: 'center' });
    }
    return true;
  } };
}
