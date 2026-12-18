const ui = id => document.getElementById('geo-' + id);
const root = document.getElementById('geo');
const checks = [...ui('network').querySelectorAll('input')];
const names = {node:'Węzeł', online:'Online', offline:'Offline', unknown:'Brak danych',
    olt:'OLT', good:'Dobry', warning:'Średni', poor:'Słaby', active:'Aktywny', inactive:'Nieaktywny'};
const media = ['Przewodowe', 'Radiowe', 'Światłowód'];
const message = text => ui('message').textContent = text;
function readingAge(stamp) {
    if (!stamp) return 'brak odczytu';
    const seconds = network.serverTime - stamp + Math.floor((Date.now() - network.receivedAt) / 1000);
    if (seconds < 0) return 'czas odczytu w przyszłości';
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days) return days + (days === 1 ? ' dzień ' : ' dni ') + hours % 24 + ' godz. temu';
    if (hours) return hours + ' godz. ' + minutes % 60 + ' min temu';
    return (minutes ? minutes + ' min ' : '') + seconds % 60 + ' s temu';
}
function updateAges() {
    ui('age').hidden = !gpon;
    if (!gpon) return;
    ui('age').textContent = network.batchAt
        ? 'Odczyt zbiorczy: ' + readingAge(network.batchAt) + ' · ' + network.time
        : 'Brak odczytu zbiorczego GPON';
    const detail = ui('ont-age');
    if (detail) detail.textContent = readingAge(Number(detail.dataset.stamp));
}
const asset = key => {
    const url = new URL(import.meta.url);
    url.searchParams.set('asset', key);
    return url.href;
};
const orthoUrl = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/StandardResolution'
    + '?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=Raster&STYLES=&SRS=EPSG:3857'
    + '&WIDTH=256&HEIGHT=256&FORMAT=image/jpeg&BBOX=';
const credit = '<a href="https://www.geoportal.gov.pl/pl/dane/ortofotomapa-orto/">Ortofotomapa · GUGiK</a>';
let measuring = false, restoreLayers = false, exportFeatures = [];
const path = [];
let gpon = false;
let flat, stage = 'ładowanie MapLibre';
const state = p => p.kind === 'pc' ? network.status['pc' + p.id]?.state || 'unknown'
    : gpon ? (p.level || 'olt') : p.kind === 'node' ? 'node' : network.status[p.id]?.state || 'unknown';
const collection = features => ({type:'FeatureCollection', features});
const feature = (type, coordinates, properties) => ({type:'Feature', geometry:{type, coordinates}, properties});
const enabled = key => checks.find(c => c.value === key)?.checked;
let map, network, library, focus, busy = false, tileError = false;
let saved = {};
try { saved = JSON.parse(localStorage.getItem('lms.geo.view') || '{}') || {}; } catch {}
if (!Array.isArray(saved.center) || saved.center.length !== 2 || !saved.center.every(Number.isFinite)
    || Math.abs(saved.center[1]) > 85.052 || !Number.isFinite(saved.zoom)) saved = {};
ui('cluster').checked = saved.cluster !== false;
ui('access').checked = saved.access !== false;
function remember() {
    try {
        localStorage.setItem('lms.geo.view', JSON.stringify({
            center:flat ? flat.center() : map.getCenter().toArray(), zoom:map.getZoom(),
            layers:checks.filter(c => c.checked).map(c => c.value),
            cluster:ui('cluster').checked, access:ui('access').checked
        }));
    } catch {}
}

function options(id, title, values) {
    const select = ui(id), previous = select.value;
    select.replaceChildren(new Option(title, ''));
    for (const [value, text] of values) select.add(new Option(text, value));
    if (values.has(previous)) select.value = previous;
}
function updateFilters() {
    const rows = Object.values(network.points);
    const olts = rows.filter(p => p.kind === 'olt').sort((a,b) => a.name.localeCompare(b.name, 'pl'));
    options('olt', 'Wszystkie OLT', new Map(olts.map(p => [p.olt, p.name])));
    const ports = new Set(), reasons = new Set();
    for (const p of rows) {
        if (p.kind !== 'ont' || (ui('olt').value && p.olt !== ui('olt').value)) continue;
        ports.add(p.port);
        if (p.activity === 'inactive') reasons.add(p.reason || 'Brak przyczyny');
    }
    options('port', 'Wszystkie porty', new Map([...ports].sort((a,b) => a.localeCompare(b,'pl',{numeric:true}))
        .map(v => [v, 'PON ' + v])));
    options('reason', 'Każda przyczyna', new Map([...reasons].sort().map(v => [v,v])));
    ui('reason').hidden = ui('activity').value !== 'inactive';
}
function matches(p) {
    if (p.kind === 'pc') return ui('pc').checked;
    if (!gpon) return true;
    if (ui('olt').value && p.olt !== ui('olt').value) return false;
    if (p.kind === 'olt') return ui('show-olt').checked;
    if (!ui('show-ont').checked) return false;
    return (!ui('port').value || p.port === ui('port').value)
        && (!ui('activity').value || p.activity === ui('activity').value)
        && (ui('reason').hidden || !ui('reason').value || (p.reason || 'Brak przyczyny') === ui('reason').value)
        && (!ui('rx').value || p.level === ui('rx').value);
}
function ontKeys() {
    return Object.keys(network.points).filter(k => network.points[k].kind === 'ont' && matches(network.points[k]));
}
function saveFile(filename, type, content) {
    const a = document.createElement('a');
    a.download = filename;
    a.href = URL.createObjectURL(new Blob([content], {type}));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function exportLayers(kml) {
    if (!exportFeatures.length) return message('Brak obiektów z GPS w wybranych warstwach.');
    const features = exportFeatures.map(({geometry, properties}) => {
        if (geometry.type === 'Point') {
            const p = network.points[properties.key];
            return feature('Point', p.xy, {name:p.name, kind:p.kind, key:properties.key, status:names[state(p)],
                address:p.location, signal:p.signal, read:p.read, gpsSource:p.gpsSource});
        }
        const l = network.links[properties.index];
        return feature('LineString', geometry.coordinates, {
            name:network.points[l.src].name + ' – ' + network.points[l.dst].name,
            kind:l.access ? 'access' : 'network', medium:media[l.type], length_m:Math.round(distance(geometry.coordinates)), via:l.via.length
        });
    });
    if (kml) {
        const escape = s => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'')
            .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        const items = features.map(({geometry:{type,coordinates},properties}) => {
            const coords = type === 'Point' ? coordinates.join(',') : coordinates.map(p => p.join(',')).join(' ');
            const fields = Object.entries(properties).filter(([,v]) => v != null)
                .map(([k,v]) => '<Data name="' + k + '"><value>' + escape(v) + '</value></Data>').join('');
            return '<Placemark><name>' + escape(properties.name) + '</name><ExtendedData>' + fields
                + '</ExtendedData><' + type + '><coordinates>' + coords + '</coordinates></' + type + '></Placemark>';
        });
        saveFile('geo-mapa.kml','application/vnd.google-earth.kml+xml',
            '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
            + items.join('') + '</Document></kml>');
    } else saveFile('geo-mapa.geojson','application/geo+json',JSON.stringify(collection(features)));
    message('Wyeksportowano obiektów: ' + features.length);
}
function distance(coords) {
    const rad = Math.PI / 180;
    let meters = 0;
    for (let i = 1; i < coords.length; i++) {
        const [x,y] = coords[i-1], [lon,lat] = coords[i];
        const hav = Math.sin((lat-y)*rad/2)**2 + Math.cos(y*rad)*Math.cos(lat*rad)*Math.sin((lon-x)*rad/2)**2;
        meters += 12742017.6 * Math.asin(Math.sqrt(Math.min(1,hav)));
    }
    return meters;
}
const lengthText = meters => meters < 1000 ? meters.toFixed(1).replace('.',',') + ' m'
    : (meters/1000).toFixed(3).replace('.',',') + ' km';
function redrawPath() {
    ui('length').textContent = path.length < 2 ? (path.length ? 'Wskaż następny punkt' : 'Wskaż początek trasy')
        : 'Razem ' + lengthText(distance(path)) + ' · ostatni odcinek ' + lengthText(distance(path.slice(-2)));
    ui('undo').disabled = ui('clear').disabled = !path.length;
    if (flat) return flat.drawPath(path);
    const features = path.map(p => feature('Point', p, {}));
    if (path.length > 1) features.push(feature('LineString', path.slice(), {}));
    map.getSource('measurement').setData(collection(features));
}
let editing = null;
function pickGps(key, linkIndex = null) {
    if (busy || measuring || editing) {
        message('Poczekaj na zakończenie odświeżania lub zakończ pomiar.');
        return;
    }
    const link = linkIndex === null ? null : network.links[linkIndex];
    const pc = link ? {...link,kind:'link',name:network.points[link.src].name + ' → ' + network.points[link.dst].name}
        : key ? network.points[key] : {kind:'new',name:'Nowe urządzenie'};
    editing = {key, pc, linkIndex, panelOpen:!ui('panel').hidden, saving:false, undo:[]};
    closePanel();
    ui('panel').hidden = true;
    ui('layers').setAttribute('aria-expanded','false');
    ui('picker').hidden = false;
    ui('pc-name').textContent = pc.name + (pc.id ? ' · #' + pc.id : '') + (pc.ip ? ' · ' + pc.ip : '');
    ui('old').textContent = 'Obecne GPS: ' + (pc.xy ? pc.xy.slice().reverse().join(', ') : 'brak');
    ui('new').textContent = 'Kliknij na mapie, aby wskazać lokalizację.';
    ui('save').disabled = true;
    ui('save').textContent = link ? 'Zapisz trasę' : key ? 'Zapisz GPS' : 'Otwórz formularz LMS';
    ui('route').hidden = !link;
    ui('trace').toggleAttribute('hidden',!link);
    if (link) {
        ui('old').textContent = 'Kliknij odcinek, aby dodać punkt. Przeciągnij punkt lub odcinek. Prawy klik na punkcie usuwa go.';
        display();
        path.push(network.points[link.src].xy, ...link.via, network.points[link.dst].xy);
        updateRoute();
    } else if (pc.kind === 'node') {
        ui('old').textContent += ' · Zmiana pozycji węzła obejmie urządzenia: ' + pc.deviceCount;
    } else if (!key) ui('old').textContent = 'Po wskazaniu GPS uzupełnij dane w formularzu LMS.';
    for (const id of ['mode','layers','measure','fit','reload','query']) ui(id).disabled = true;
    if (flat) flat.selectEnabled(false);
    else map.doubleClickZoom.disable();
    root.classList.toggle('measuring', !link);
}
let highlighted = null;
function highlightLink(index = null) {
    highlighted = index;
    const overlay = ui('highlight');
    overlay.toggleAttribute('hidden', index === null);
    if (index === null) return;
    const link = network.links[index];
    const center = overlay.lastElementChild;
    center.setAttribute('stroke', ['#2563bc','#c25b09','#813acb'][link.type] || '#738198');
    center.setAttribute('stroke-dasharray', link.type === 1 ? '12 7' : 'none');
    drawRoute();
}
function drawRoute() {
    if (highlighted !== null) {
        const {src, dst, via} = network.links[highlighted];
        const coords = [network.points[src].xy, ...via, network.points[dst].xy].map(xy => {
            const p = flat ? flat.pixel(xy) : map.project(xy);
            return p.x + ',' + p.y;
        }).join(' ');
        for (const stroke of ui('highlight').children) stroke.setAttribute('points', coords);
    }
    if (editing?.pc.kind !== 'link') return;
    const trace = ui('trace');
    const pixels = path.map(xy => flat ? flat.pixel(xy) : map.project(xy));
    const coords = pixels.map(p => p.x + ',' + p.y).join(' ');
    for (const stroke of trace.querySelectorAll('polyline')) stroke.setAttribute('points', coords);
    function shapes(parent, tag, count) {
        while (parent.childElementCount > count) parent.lastChild.remove();
        while (parent.childElementCount < count) parent.append(document.createElementNS(trace.namespaceURI,tag));
        return parent.children;
    }
    const segments = shapes(ui('segments'),'line',pixels.length-1);
    const handles = shapes(ui('handles'),'circle',pixels.length);
    pixels.forEach(({x,y},i) => {
        if (i) {
            const segment = segments[i-1];
            segment.setAttribute('x1',pixels[i-1].x);
            segment.setAttribute('y1',pixels[i-1].y);
            segment.setAttribute('x2',x);
            segment.setAttribute('y2',y);
            segment.dataset.insert = i;
        }
        const handle = handles[i];
        const fixed = !i || i === pixels.length-1;
        handle.dataset.index = i;
        handle.setAttribute('cx',x);
        handle.setAttribute('cy',y);
        handle.setAttribute('r',fixed || i === editing.selected ? 8 : 6);
        handle.classList.toggle('fixed',fixed);
        handle.classList.toggle('active',i === editing.selected);
    });
}
function updateRoute(selected = null) {
    editing.selected = selected;
    ui('back').disabled = !!editing.drag || !editing.undo.length;
    ui('remove').disabled = !!editing.drag || !selected;
    ui('new').textContent = 'Punkty pośrednie: ' + (path.length-2) + ' · ' + lengthText(distance(path));
    ui('save').disabled = !!editing.drag || JSON.stringify(path.slice(1,-1)) === JSON.stringify(editing.pc.via);
    drawRoute();
}
function rememberRoute(before) {
    editing.undo.push(before);
    if (editing.undo.length > 50) editing.undo.shift();
}
function deleteVertex(i) {
    if (!editing || editing.saving || editing.drag || !(i > 0 && i < path.length-1)) return;
    rememberRoute(path.slice());
    path.splice(i,1);
    updateRoute();
}
function initRouteEditor() {
    const trace = ui('trace');
    if (flat) map.events.register('move',map,drawRoute);
    else map.on('move',drawRoute);
    if (window.ResizeObserver) new ResizeObserver(drawRoute).observe(ui('map'));
    function coordinate(e) {
        const rect = trace.getBoundingClientRect();
        const x = Math.max(0,Math.min(rect.width,e.clientX-rect.left));
        const y = Math.max(0,Math.min(rect.height,e.clientY-rect.top));
        const [lon,lat] = flat ? flat.unproject(x,y) : map.unproject([x,y]).toArray();
        return [Number((((lon+540)%360)-180).toFixed(6)),Number(lat.toFixed(6))];
    }
    trace.oncontextmenu = e => {
        e.preventDefault();
        deleteVertex(Number(e.target.dataset.index));
    };
    trace.onpointerdown = e => {
        if (e.button !== 0 || !e.isPrimary || editing.saving || editing.drag) return;
        const insert = Number(e.target.dataset.insert);
        const i = insert || Number(e.target.dataset.index);
        if (!i || (!insert && i === path.length-1)) return;
        e.preventDefault();
        if (insert && path.length >= 1002) {
            ui('new').textContent = 'Maksymalnie 1000 punktów pośrednich.';
            return;
        }
        trace.setPointerCapture(e.pointerId);
        trace.classList.add('dragging');
        editing.drag = {id:e.pointerId, before:path.slice(), i, x:e.clientX, y:e.clientY};
        if (insert) path.splice(i,0,coordinate(e));
        updateRoute(i);
    };
    trace.onpointermove = e => {
        const drag = editing?.drag;
        if (!drag || drag.id !== e.pointerId) return;
        if (!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y) < 3) return;
        drag.moved = true;
        path[drag.i] = coordinate(e);
        drawRoute();
        ui('new').textContent = 'Punkty pośrednie: ' + (path.length-2) + ' · ' + lengthText(distance(path));
    };
    function finish(e) {
        const drag = editing?.drag;
        if (!drag || drag.id !== e.pointerId) return;
        editing.drag = null;
        trace.classList.remove('dragging');
        if (e.type !== 'pointerup') {
            path.splice(0,path.length,...drag.before);
            updateRoute();
            return;
        }
        if (drag.moved) path[drag.i] = coordinate(e);
        const point = path[drag.i];
        if ([path[drag.i-1],path[drag.i+1]].some(p => p[0] === point[0] && p[1] === point[1])) {
            path.splice(0,path.length,...drag.before);
            updateRoute();
            return;
        }
        if (JSON.stringify(path) !== JSON.stringify(drag.before)) rememberRoute(drag.before);
        updateRoute(drag.i);
    }
    trace.onpointerup = trace.onpointercancel = trace.onlostpointercapture = finish;
    ui('remove').onclick = () => deleteVertex(editing.selected);
}
function previewGps(xy) {
    if (editing.saving || editing.pc.kind === 'link') return;
    const lon = Number((((xy[0] + 540) % 360) - 180).toFixed(6));
    const lat = Number(xy[1].toFixed(6));
    path.splice(0,path.length,[lon,lat]);
    redrawPath();
    ui('new').textContent = 'Nowe GPS: ' + lat + ', ' + lon + ' · Kliknij ponownie, aby poprawić.';
    ui('save').disabled = editing.pc.xy?.[0] === lon && editing.pc.xy?.[1] === lat;
}
function stopGps() {
    const {key,panelOpen,linkIndex} = editing;
    editing = null;
    path.length = 0;
    redrawPath();
    ui('picker').hidden = true;
    ui('trace').setAttribute('hidden','');
    if (linkIndex !== null) display();
    ui('panel').hidden = !panelOpen;
    ui('layers').setAttribute('aria-expanded',String(panelOpen));
    for (const id of ['mode','layers','measure','fit','reload','query','cancel']) ui(id).disabled = false;
    if (flat) flat.selectEnabled(true);
    else map.doubleClickZoom.enable();
    root.classList.remove('measuring');
    if (linkIndex !== null) inspectLink(linkIndex);
    else if (key) details(key);
}
async function saveGps() {
    if (!editing || editing.saving || !path.length) return;
    const {pc,key} = editing;
    const [longitude,latitude] = path[0];
    if (pc.kind === 'new') {
        const url = '?m=netdevadd&geomap_lon=' + longitude + '&geomap_lat=' + latitude;
        stopGps();
        window.open(url,'_blank','noopener');
        return;
    }
    if (pc.kind === 'link' && pc.via.length && path.length === 2
        && !confirm('Usunąć wszystkie punkty pośrednie tej trasy?')) return;
    editing.saving = true;
    ui('remove').disabled = ui('back').disabled = true;
    ui('save').disabled = ui('cancel').disabled = true;
    ui('new').textContent = 'Zapisywanie…';
    try {
        const isPc = pc.kind === 'pc';
        const data = isPc ? {longitude,latitude} : {kind:pc.kind,
            geometry:JSON.stringify(pc.kind === 'link' ? path.slice(1,-1) : path[0])};
        const response = await fetch('?m=geomap&data=' + (isPc ? 'savegps' : 'saveinfra'), {
            method:'POST', cache:'no-store',
            body:new URLSearchParams({id:pc.id, ...data, version:pc.gpsVersion})
        });
        if (response.status === 409 || response.status === 403) {
            stopGps();
            await refresh(true);
            message(response.status === 409 ? 'Dane zmieniły się. Sprawdź aktualny przebieg lub GPS przed ponowną próbą.'
                : 'Brak dostępu do edycji. Sprawdź sesję i uprawnienia.');
            return;
        }
        if (!response.ok || !(await response.json()).saved) throw Error('GPS');
    } catch {
        ui('new').textContent = 'Nie potwierdzono zapisu. Anuluj i odśwież mapę, aby sprawdzić dane.';
        ui('cancel').disabled = false;
        return;
    }
    stopGps();
    const previous = network;
    await refresh(true);
    if (network !== previous) {
        if (network.points[key]) details(key);
        if (pc.kind === 'link') {
            const index = network.links.findIndex(l => l.id === pc.id);
            if (index >= 0) inspectLink(index);
        }
        message((pc.kind === 'link' ? 'Zapisano trasę ' : 'Zapisano GPS ') + pc.name + '.');
    } else message('Zapisano zmiany. Odśwież mapę, aby pobrać aktualne dane.');
}
function toolsInit(layers) {
    initRouteEditor();
    ui('back').onclick = () => {
        path.splice(0,path.length,...editing.undo.pop());
        updateRoute();
    };
    ui('add').onclick = () => pickGps(null);
    ui('history').onclick = () => {
        const form = document.createElement('form');
        form.action = '?m=archiveview';
        form.method = 'post';
        form.target = '_blank';
        for (const name of ['module','resourceid','resourcetype','user','datefrom','dateto','propertyname','propertyvalue']) {
            const input = document.createElement('input');
            input.name = name;
            input.type = 'hidden';
            input.value = name === 'module' ? 'geomap' : '';
            form.append(input);
        }
        document.body.append(form);
        form.submit();
        form.remove();
    };
    ui('links').onclick = () => {
        panel('Połączenia z GPS');
        const search = append('input','');
        search.type = 'search';
        search.placeholder = 'Urządzenie lub ID łącza';
        const list = append('div','');
        search.oninput = () => {
            list.replaceChildren();
            let count = 0;
            network.links.forEach((l,i) => {
                const title = (l.access ? 'Przyłącze' : '#' + l.id) + ' · ' + network.points[l.src].name + ' → ' + network.points[l.dst].name
                    + ' · ' + (media[l.type] || 'Inne');
                if (!title.toLowerCase().includes(search.value.toLowerCase())) return;
                count++;
                if (count > 100) return;
                const b = document.createElement('button');
                b.textContent = title;
                b.onclick = () => {
                    inspectLink(i);
                    fit([network.points[l.src], network.points[l.dst], ...l.via.map(xy => ({xy}))]);
                };
                list.append(b);
            });
            if (count > 100) list.append('Pierwsze 100 z ' + count + '. Zawęź wyszukiwanie.');
            if (!count) list.append('Brak pasujących połączeń.');
        };
        search.oninput();
    };
    ui('save').onclick = saveGps;
    ui('cancel').onclick = stopGps;
    function measure(active) {
        if (active) {
            restoreLayers = !ui('panel').hidden;
            closePanel();
            layers(false);
        } else {
            path.length = 0;
            layers(restoreLayers);
        }
        measuring = active;
        if (flat) flat.selectEnabled(!active);
        else if (active) map.doubleClickZoom.disable();
        else map.doubleClickZoom.enable();
        root.classList.toggle('measuring',active);
        ui('measure').setAttribute('aria-pressed',String(active));
        ui('ruler').hidden = !active;
        redrawPath();
    }
    for (const id of ['measure','base','kml','json']) ui(id).disabled = false;
    ui('measure').onclick = () => measure(!measuring);
    ui('stop').onclick = () => measure(false);
    ui('undo').onclick = () => { path.pop(); redrawPath(); };
    ui('clear').onclick = () => { path.length = 0; redrawPath(); };
    ui('json').onclick = () => exportLayers(false);
    ui('kml').onclick = () => exportLayers(true);
    ui('base').onchange = () => {
        const ortho = ui('base').value === 'ortho';
        tileError = false;
        if (flat) flat.basemap(ortho);
        else {
            map.setLayoutProperty('ortho','visibility',ortho ? 'visible' : 'none');
            map.setLayoutProperty('base','visibility',ortho ? 'none' : 'visible');
        }
        message(ortho ? 'Ortofotomapa GUGiK · zasięg Polski' : 'OpenStreetMap');
    };
}
function gpsActions(xy) {
    if (!xy) return;
    const gps = xy.slice().reverse().join(', ');
    append('button','Kopiuj GPS').onclick = async e => {
        const button = e.currentTarget;
        try {
            await navigator.clipboard.writeText(gps);
            button.textContent = 'Skopiowano GPS';
        } catch { window.prompt('Skopiuj współrzędne GPS',gps); }
    };
    const link = append('a','Nawiguj w Google Maps ↗');
    link.className = 'geo-nav';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(gps);
}
function exportArea() {
    const rows = [['OLT','Port PON','ONT ID','Numer seryjny','Opis','Lokalizacja','Status','Przyczyna',
        'ONT RX','OLT RX','Czas odczytu','Szerokość','Długość']];
    for (const key of ontKeys()) {
        const p = network.points[key];
        if (!p.xy) continue;
        const pos = flat ? flat.pixel(p.xy) : map.project(p.xy);
        if (!pos || pos.x < 0 || pos.y < 0 || pos.x > ui('map').clientWidth || pos.y > ui('map').clientHeight) continue;
        rows.push([p.site,p.port,p.onu,p.serial,p.name,p.location,names[p.activity],p.reason,
            p.signal,p.oltSignal,p.read,p.xy[1],p.xy[0]]);
    }
    if (rows.length === 1) return message('Brak pasujących ONT w tym obszarze mapy.');
    function cell(value) {
        const s = String(value ?? '');
        const prefix = /^\s*[=+@-]/.test(s) && !/^-\d+([.,]\d+)?(\s*dBm)?$/i.test(s) ? "'" : '';
        return '"' + prefix + s.replace(/"/g, '""') + '"';
    }
    const csv = '\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n');
    saveFile('geo-mapa-ont.csv','text/csv;charset=utf-8',csv);
    message('Wyeksportowano ONT: ' + (rows.length - 1));
}
function display() {
    const points = [], lines = [], counts = {node:0, device:0, online:0, offline:0, unknown:0};
    let missing = 0, computers = 0, ontCount = 0, accessCount = 0;
    for (const [key, p] of Object.entries(network.points)) {
        if (!matches(p)) continue;
        const status = state(p);
        if (p.kind === 'pc') computers++;
        if (p.kind === 'ont') ontCount++;
        if (!gpon || p.kind !== 'pc') counts[status] = (counts[status] || 0) + 1;
        if (p.kind === 'device') counts.device++;
        if (!p.xy) missing++;
        else if (gpon || ((p.kind === 'pc' || enabled(p.kind)) && enabled(status))) {
            points.push(feature('Point', p.xy, {key, status:gpon && p.kind === 'pc' ? 'pc' : status}));
        }
    }
    network.links.forEach((link, index) => {
        if (editing?.linkIndex === index || !enabled(String(link.type))) return;
        const {src, dst, via} = link;
        if (link.access) {
            if (!ui('pc').checked || !ui('access').checked || !enabled(state(network.points[src]))) return;
            accessCount++;
        }
        lines.push(feature('LineString', [network.points[src].xy, ...via, network.points[dst].xy],
            {index, medium:link.type, width:link.access ? 1.6 : 3}));
    });
    for (const c of checks) {
        const counter = c.parentElement.querySelector('b');
        if (counter) counter.textContent = counts[c.value];
    }
    ui('missing').textContent = 'Bez GPS · ' + missing;
    ui('pc-count').textContent = ui('pc').checked ? computers : '';
    ui('access-layer').hidden = gpon || !network.hasComputers || !ui('pc').checked;
    ui('access-count').textContent = ui('access').checked ? accessCount : '';
    exportFeatures = points.concat(lines);
    if (highlighted !== null && !lines.some(l => l.properties.index === highlighted)) closePanel();
    if (flat) flat.draw(points, lines);
    else {
        map.getSource('objects').setData(collection(points));
        map.getSource('routes').setData(collection(lines));
    }
    if (gpon) {
        ui('summary').replaceChildren();
        for (const [level,color,label] of [['olt','#235bb3','OLT'],['good','#008662','Dobry ≥ −25,9'],
            ['warning','#b47800','Średni'],['poor','#cf3348','Słaby −39 do −28'],['unknown','#738198','Brak RX']]) {
            const line = document.createElement('div');
            line.style.color = color;
            line.textContent = '● ' + label + ' · ' + (counts[level] || 0);
            ui('summary').append(line);
        }
        ui('list').textContent = 'Lista ONT · ' + ontCount;
        if (computers) {
            const label = document.createElement('div');
            label.style.color = '#7a36ae';
            label.textContent = '● Komputery · ' + computers;
            ui('summary').append(label);
        }
        message('GPON · Na mapie: ' + points.length + ' · Bez GPS: ' + missing);
    } else message('Statusy z ' + network.time + ' · Na mapie: ' + points.length + ' obiektów, '
        + lines.length + ' połączeń' + (tileError ? ' · Podkład OSM niedostępny' : ''));
    if (focus && network.points[focus]) details(focus);
}

function fit(rows = Object.values(network.points).filter(p => p.xy && matches(p))) {
    if (flat) return flat.fit(rows);
    const bounds = new library.LngLatBounds();
    for (const p of rows) bounds.extend(p.xy);
    if (!bounds.isEmpty()) map.fitBounds(bounds, {padding:55, maxZoom:16, duration:0});
}

function panel(title) {
    highlightLink(null);
    focus = null;
    if (root.clientWidth < 720) {
        ui('panel').hidden = true;
        ui('layers').setAttribute('aria-expanded', 'false');
    }
    ui('info').hidden = false;
    ui('content').replaceChildren();
    ui('info').scrollTop = 0;
    append('h3', title);
}
function append(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    ui('content').append(el);
    return el;
}
function details(key) {
    const p = network.points[key];
    if (!p) return;
    panel(p.name);
    focus = key;
    gpsActions(p.xy);
    if (p.kind === 'pc') {
        if (p.gpsVersion) {
            const button = append('button','Wyznacz GPS');
            button.id = 'geo-set-gps';
            button.onclick = () => pickGps(key);
        }
        append('p', 'Komputer klienta · ' + names[state(p)]);
        if (p.connection) {
            const {device,type} = p.connection;
            const target = network.points[device];
            append('p','Przyłącze · ' + (media[type] || 'Inne'));
            append('button','Urządzenie: ' + target.name).onclick = () => choose(device);
            if (target.inherited) append('button','Węzeł: ' + target.site).onclick = () => choose(target.inherited);
            if (!target.xy) append('small','Brak GPS urządzenia i węzła.');
            else if (p.xy && distance([p.xy,target.xy]) === 0) append('small','Oba końce mają to samo GPS.');
        }
        if (p.ip) append('p', 'IP: ' + p.ip);
        if (p.location) append('p', p.location);
        if (network.status[key]) append('p', 'Ostatnio online: ' + network.status[key].seen);
        append('small', p.xy ? p.xy.slice().reverse().join(', ') : 'Brak współrzędnych GPS');
        append('a', 'Karta komputera ↗').href = '?m=nodeinfo&id=' + p.id;
        return;
    }
    if (gpon) {
        if (p.kind === 'olt') {
            append('p', 'OLT · ' + p.total + ' ONT');
            append('p', 'Aktywne: ' + p.active + ' · Nieaktywne: ' + p.inactive + ' · Słaby RX: ' + p.poor);
            if (p.failed) append('p', 'Ostatni odczyt OLT był niepełny.');
            append('button', 'Pokaż ONT tego OLT').onclick = () => {
                ui('olt').value = key;
                for (const id of ['port','rx','activity','reason']) ui(id).value = '';
                updateFilters();
                closePanel();
                display();
                fit();
                results('ONT · ' + p.name, ontKeys());
            };
        } else {
            append('p', p.site + ' · PON ' + p.port + ' · ONT ' + p.onu);
            append('p', names[p.activity] + (p.reason ? ' · ' + p.reason : ''));
            append('p', 'ONT RX: ' + (p.signal || '—') + ' · ' + names[p.level]);
            append('p', 'OLT RX: ' + (p.oltSignal || '—'));
            append('p', 'SN: ' + (p.serial || '—'));
            if (network.hasComputers && p.id) {
                for (const slot of [1,2]) {
                    const host = p.hosts?.[slot];
                    append('p', 'Host ' + slot + ': ' + (host ? [host.name,host.ip].filter(Boolean).join(' / ') : '—'));
                }
            }
            append('small', 'Odczyt: ' + (p.read || 'brak'));
            if (p.readAt) {
                const age = append('strong',readingAge(p.readAt));
                age.id = 'geo-ont-age';
                age.dataset.stamp = p.readAt;
            }
            if (p.gpsSource) append('small', p.gpsSource);
            append('button', 'Statystyki OLT').onclick = () => details(p.olt);
        }
        if (p.location) append('p', p.location);
        append('small', p.xy ? p.xy.slice().reverse().join(', ') : 'Brak współrzędnych GPS');
        if (p.id && network.dasanLinks) append('a', 'Karta ' + p.kind.toUpperCase() + ' ↗').href =
            '?m=gpondasan' + (p.kind === 'olt' ? 'olt' : 'onu') + 'info&id=' + p.id;
        return;
    }
    append('p', p.kind === 'node' ? 'Węzeł sieciowy' : 'Urządzenie · ' + names[state(p)]);
    if (p.inherited) {
        append('small','GPS z węzła. Zmiana jego pozycji obejmie wszystkie przypisane urządzenia.');
        append('button','Otwórz węzeł · ' + p.site).onclick = () => details(p.inherited);
    } else if (p.gpsVersion) {
        append('button',p.kind === 'node' ? 'Wyznacz GPS węzła' : 'Wyznacz GPS urządzenia').onclick = () => pickGps(key);
    }
    if (p.site) append('p', 'Węzeł: ' + p.site);
    if (p.location) append('p', p.location);
    if (p.ip) append('p', 'IP: ' + p.ip);
    if (p.kind === 'device' && network.status[p.id]) append('p', 'Ostatnio online: ' + network.status[p.id].seen);
    append('small', p.xy ? p.xy.slice().reverse().join(', ') : 'Brak współrzędnych GPS');
    append('a', 'Otwórz kartę LMS ↗').href = '?m=' + (p.kind === 'node' ? 'netnodeinfo' : 'netdevinfo') + '&id=' + p.id;
}
function choose(key) {
    const p = network.points[key];
    if (p.xy) {
        for (const c of checks) if ([p.kind, state(p)].includes(c.value)) c.checked = true;
        display();
        if (flat) flat.locate(p.xy);
        else map.easeTo({center:p.xy, zoom:Math.max(17, map.getZoom()), duration:450});
    }
    details(key);
}
function results(title, keys) {
    panel(title + ' · ' + keys.length);
    let next = 0;
    function page() {
        for (const key of keys.slice(next, next + 50)) {
            const p = network.points[key];
            append('button', [p.kind === 'pc' ? 'Komputer' : p.kind === 'ont' ? 'ONT' : '', p.name, p.ip,
                p.location, p.serial, p.signal, names[state(p)], !p.xy && p.gpsSource].filter(Boolean).join(' · '))
                .onclick = () => choose(key);
        }
        next += 50;
        if (next < keys.length) append('button', 'Pokaż kolejne').onclick = e => {
            e.target.remove();
            page();
        };
    }
    page();
}
function closePanel() {
    highlightLink(null);
    focus = null;
    ui('info').hidden = true;
    ui('query').value = '';
}
function search() {
    const query = ui('query').value.trim().toLowerCase();
    if (!query) return closePanel();
    results('Wyniki', Object.keys(network.points).filter(key => {
        const p = network.points[key];
        return matches(p) && [p.name, p.site, p.ip, p.location, p.serial].join(' ').toLowerCase().includes(query);
    }));
}
function inspect(event) {
    const hits = map.queryRenderedFeatures(event.point, {layers:['groups','single','wire','radio']});
    const group = hits.find(h => h.layer.id === 'groups');
    if (group) {
        message('Grupa: ' + group.properties.point_count + ' obiektów · Kliknij punkt, aby zobaczyć szczegóły.');
        map.easeTo({center:group.geometry.coordinates, zoom:Math.min(17, map.getZoom() + 3)});
        return;
    }
    const keys = [...new Set(hits.filter(h => h.layer.id === 'single' && network.points[h.properties.key]).map(h => h.properties.key))];
    if (keys.length > 1) return results('W tej lokalizacji', keys);
    if (keys.length) return details(keys[0]);
    if (!hits.length) return closePanel();
    if (network.links[hits[0].properties.index]) inspectLink(hits[0].properties.index);
}
function inspectLink(index) {
    const link = network.links[index];
    panel((link.access ? 'Przyłącze · ' : '') + (media[link.type] || 'Inne'));
    highlightLink(index);
    if (link.access && network.points[link.dst].site) append('p','Węzeł: ' + network.points[link.dst].site);
    if (link.gpsVersion) append('button',link.via.length ? 'Edytuj trasę' : 'Narysuj trasę').onclick = () => pickGps(null,index);
    append('p','Długość na mapie: ' + lengthText(distance([network.points[link.src].xy, ...link.via, network.points[link.dst].xy])));
    for (const key of [link.src, link.dst]) append('button', network.points[key].name).onclick = () => choose(key);
    if (+link.speed) append('p', link.speed / 1000 + ' Mbit/s');
    append('small', link.via.length ? 'Punkty pośrednie: ' + link.via.length : 'Połączenie umowne bez punktów pośrednich');
}

async function refresh(full, target = gpon) {
    if (busy || editing || selection) return;
    busy = true;
    ui('mode').disabled = true;
    ui('pc').disabled = true;
    try {
        const request = '?m=geomap&data=' + (target ? 'gpon' : full ? 'network' : 'status')
            + (ui('pc').checked ? '&computers=1' : '')
            + (target && !full && network?.revision ? '&revision=' + encodeURIComponent(network.revision) : '');
        const response = await fetch(request, {cache:'no-store'});
        if (target && !full && response.status === 204) return;
        if (target && response.status === 403) {
            location.reload();
            return;
        }
        if (!response.ok) throw Error(response.status);
        const data = await response.json();
        if (!data.status || ((full || target) && (!data.points || !data.links))) throw Error('Niekompletne dane');
        const first = !network;
        if (network?.hasComputers && !data.hasComputers && !full) return location.reload();
        const switched = target !== gpon;
        if ((full || target) && !first && (full || !focus || !data.points[focus])) closePanel();
        gpon = target;
        network = full || gpon ? data : {...network, ...data};
        if (gpon) network.receivedAt = Date.now();
        updateAges();
        ui('mode').hidden = !data.hasGpon;
        ui('monitor').hidden = !data.hasMonitor;
        ui('group').hidden = !data.canGroup;
        ui('report').hidden = !data.hasReport;
        ui('computers').hidden = !data.hasComputers;
        if (!data.hasComputers) ui('pc').checked = false;
        ui('mode').setAttribute('aria-pressed',String(gpon));
        ui('mode').textContent = gpon ? 'Wróć do sieci' : 'GPON';
        ui('network').hidden = gpon;
        ui('links').hidden = !network.links.length;
        ui('history').hidden = !network.history;
        ui('add').hidden = !network.canAdd;
        ui('gpon').hidden = !gpon;
        ui('query').placeholder = gpon ? 'Opis, SN, adres, OLT…' : 'Nazwa, adres lub IP…';
        if (gpon) updateFilters();
        display();
        if ((first && !saved.center) || switched) fit();
    } catch (error) {
        console.error(error);
        message('Nie udało się pobrać danych LMS. Sprawdź sesję i kliknij Odśwież.'
            + (network ? ' Ostatnie dane: ' + network.time : ''));
    } finally { busy = false; ui('mode').disabled = false; ui('pc').disabled = false; }
}

function assignmentReport() {
    const dialog = ui('assignments'), rows = ui('rows');
    let report;
    const unassigned = ont => !ont.hosts.some(Boolean);
    function element(parent, tag, text = '') {
        const el = document.createElement(tag);
        el.textContent = text;
        parent.append(el);
        return el;
    }
    function link(parent, text, module, id) {
        const a = element(parent,'a',text);
        a.href = '?m=' + module + '&id=' + id;
        a.target = '_blank';
        a.rel = 'noopener';
    }
    function render() {
        if (!report) return;
        const term = ui('find').value.trim().toLowerCase();
        const matches = report.customers.filter(c => {
            if (ui('unassigned').checked && !c.onts.some(unassigned)) return false;
            return !term || [c.id, c.name, ...c.onts.flatMap(o => [o.serial,o.description]),
                ...c.pcs.flatMap(pc => [pc.name,pc.ip,pc.location])].join(' ').toLowerCase().includes(term);
        });
        const missing = matches.reduce((sum,c) => sum + c.onts.filter(unassigned).length,0);
        ui('count').textContent = 'Klienci: ' + matches.length + ' z ' + report.customers.length
            + ' · ONT bez Hostów: ' + missing + ' · Cała sieć, również bez GPS';
        rows.replaceChildren();
        rows.scrollTop = 0;
        let next = 0;
        function page() {
            for (const c of matches.slice(next,next+30)) {
                const card = element(rows,'article');
                link(card, '#' + c.id + ' · ' + c.name, 'customerinfo', c.id);
                const columns = element(card,'div');
                const onts = element(columns,'section'), pcs = element(columns,'section');
                element(onts,'strong','ONT klienta · ' + c.onts.length);
                element(pcs,'strong','Komputery · ' + c.pcs.length);
                for (const o of c.onts) {
                    if (ui('unassigned').checked && !unassigned(o)) continue;
                    const line = element(onts,'p');
                    link(line, o.serial || 'ONT #' + o.id, 'gpondasanonuinfo', o.id);
                    if (report.canEdit) {
                        line.append(' · ');
                        link(line,'Edytuj ONT ↗','gpondasanonuedit',o.id);
                    }
                    if (o.description) line.append('\n' + o.description);
                    if (unassigned(o)) element(line,'span','\nBrak przypisanych Hostów').className = 'unassigned';
                    else o.hosts.forEach((id,i) => {
                        const pc = c.pcs.find(p => p.id === id);
                        line.append('\nHost ' + (i+1) + ': ' + (pc ? pc.name + ' (#' + id + ')' : id ? 'spoza listy klienta' : '—'));
                    });
                }
                for (const pc of c.pcs) {
                    const line = element(pcs,'p');
                    link(line, pc.name + ' (#' + pc.id + ')', 'nodeinfo', pc.id);
                    if (pc.ip) line.append(' · ' + pc.ip);
                    if (pc.location) line.append('\n' + pc.location);
                    line.append('\n' + (pc.xy ? pc.xy.slice().reverse().join(', ') : 'Brak GPS'));
                }
            }
            next += 30;
            if (next < matches.length) element(rows,'button','Pokaż kolejnych klientów').onclick = e => {
                e.currentTarget.remove();
                page();
            };
        }
        page();
    }
    async function load() {
        if (!dialog.open) dialog.showModal();
        ui('count').textContent = 'Pobieranie przypisań…';
        rows.replaceChildren();
        report = null;
        ui('update').disabled = true;
        try {
            const response = await fetch('?m=geomap&data=assignments',{cache:'no-store'});
            if (!response.ok) throw Error(response.status);
            report = await response.json();
            render();
        } catch {
            ui('count').textContent = 'Nie udało się pobrać raportu. Sprawdź sesję i uprawnienia.';
        } finally { ui('update').disabled = false; }
    }
    ui('report').onclick = ui('update').onclick = load;
    ui('dismiss').onclick = () => dialog.close();
    ui('find').oninput = ui('unassigned').onchange = render;
}
// Test in Web Mercator so the boundary follows the straight segments drawn on the map.
let selection = null;
const plane = ([lon,lat]) => [lon, Math.asinh(Math.tan(lat*Math.PI/180))*180/Math.PI];
function side(a,b,p) {
    const d = (b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0]);
    return Math.abs(d) < 1e-13 ? 0 : Math.sign(d);
}
function between(a,b,p) {
    return p.every((v,i) => v >= Math.min(a[i],b[i]) && v <= Math.max(a[i],b[i]));
}
function validArea(poly) {
    const n = poly.length;
    if (n < 3 || !poly.some(p => side(poly[0],poly[1],p))) return false;
    for (let i=0; i<n; i++) {
        const a = poly[i], b = poly[(i+1)%n];
        for (let j=i+2; j<n; j++) {
            if (!i && j === n-1) continue;
            const c = poly[j], d = poly[(j+1)%n];
            const s = side(a,b,c), t = side(a,b,d), u = side(c,d,a), v = side(c,d,b);
            if ((s*t < 0 && u*v < 0) || (!s && between(a,b,c)) || (!t && between(a,b,d))
                || (!u && between(c,d,a)) || (!v && between(c,d,b))) return false;
        }
    }
    return true;
}
function inside(poly,p) {
    let hit = false;
    for (let i=0,j=poly.length-1;i<poly.length;j=i++) {
        const a=poly[j], b=poly[i];
        if (!side(a,b,p) && between(a,b,p)) return true;
        if ((a[1]>p[1]) !== (b[1]>p[1]) && p[0] < a[0]+(p[1]-a[1])*(b[0]-a[0])/(b[1]-a[1])) hit = !hit;
    }
    return hit;
}
function drawSelection() {
    if (!selection) return;
    const project = xy => flat ? flat.pixel(xy) : map.project(xy);
    const svg = ui('area'), start = ui('area-start'), vertices = svg.querySelector('g');
    const points = selection.vertices.map(project);
    svg.querySelector('polygon').setAttribute('points',points.map(p=>p.x+','+p.y).join(' '));
    start.toggleAttribute('hidden',!points.length);
    start.classList.toggle('ready',!ui('review').disabled);
    vertices.replaceChildren();
    points.forEach((p,i) => {
        const dot = i ? document.createElementNS(svg.namespaceURI,'circle') : start;
        if (i) { dot.setAttribute('r',5); vertices.append(dot); }
        dot.setAttribute('cx',p.x);
        dot.setAttribute('cy',p.y);
    });
    const rings = selection.members.map(pc => {
        const {x,y} = project(pc.xy);
        return 'M'+(x-11)+' '+y+'a11 11 0 1 0 22 0a11 11 0 1 0 -22 0';
    });
    svg.querySelector('path').setAttribute('d',rings.join(' '));
}
function selectArea(xy) {
    const points = selection.vertices;
    if (xy) {
        const last = points[points.length-1];
        if (last && last[0] === xy[0] && last[1] === xy[1]) return;
        points.push(xy);
    }
    const poly = points.map(plane), valid = validArea(poly);
    selection.members = valid ? selection.candidates.filter(pc => inside(poly,plane(pc.xy))) : [];
    const customers = new Map();
    for (const pc of selection.members) {
        if (!customers.has(pc.customerId)) {
            customers.set(pc.customerId, {id:pc.customerId, name:pc.customerName, computers:[]});
        }
        customers.get(pc.customerId).computers.push(pc);
    }
    selection.customers = [...customers.values()];
    const count = selection.members.length;
    ui('review').disabled = !count;
    ui('area-undo').disabled = ui('area-clear').disabled = !points.length;
    ui('selection-count').textContent = points.length < 3
        ? 'Klikaj na mapie, aby wyznaczyć obszar. Punkty: ' + points.length + ' (minimum 3).'
        : !valid ? 'Obrys przecina się lub nie ma powierzchni. Cofnij ostatni punkt.'
        : 'Komputery: ' + count + ' · Klienci: ' + customers.size + (count ? ' · Kliknij pierwszy punkt lub sprawdź listę.' : ' · Zmień obrys lub filtry.');
    drawSelection();
}
function groupTools(layers) {
    const dialog = ui('group-dialog'), form = ui('group-form'), list = ui('group-members');
    const all = ui('group-all'), submit = ui('group-submit'), error = ui('group-error');
    let saving = false;
    const buttons = ['mode','layers','measure','fit','reload','query','group'];
    function clustering(active) {
        if (flat) {
            flat.selectEnabled(!active);
            flat.redraw();
        } else {
            if (active) map.doubleClickZoom.disable();
            else map.doubleClickZoom.enable();
            map.getSource('objects').setClusterOptions({cluster:!active && ui('cluster').checked});
        }
    }
    if (flat) map.events.register('move',map,drawSelection);
    else map.on('move',drawSelection);
    if (window.ResizeObserver) new ResizeObserver(drawSelection).observe(ui('map'));
    ui('group').onclick = async () => {
        if (busy || selection || editing || measuring) return message('Zakończ pomiar lub edycję i poczekaj na dane.');
        if (!ui('pc').checked) {
            ui('pc').checked = true;
            await refresh(true);
        }
        const candidates = exportFeatures.filter(f => f.geometry.type === 'Point')
            .map(f => network.points[f.properties.key]).filter(pc => pc.kind === 'pc' && pc.customerId && pc.groupVersion);
        if (!candidates.length) return message('Brak dostępnych klientów z widocznymi komputerami z GPS. Sprawdź warstwy i filtry.');
        selection = {vertices:[], members:[], candidates, omitted:new Set(), panelOpen:!ui('panel').hidden};
        closePanel();
        layers(false);
        form.reset();
        for (const id of buttons) ui(id).disabled = true;
        ui('selection').hidden = false;
        ui('area').removeAttribute('hidden');
        root.classList.add('measuring');
        clustering(true);
        selectArea();
    };
    function stop() {
        const open = selection.panelOpen;
        selection = null;
        layers(open);
        for (const id of buttons) ui(id).disabled = false;
        ui('selection').hidden = true;
        ui('area').setAttribute('hidden','');
        root.classList.remove('measuring');
        list.replaceChildren();
        clustering(false);
    }
    ui('area-stop').onclick = stop;
    ui('area-undo').onclick = () => { selection.vertices.pop(); selectArea(); };
    ui('area-clear').onclick = () => { selection.vertices.length = 0; selection.omitted.clear(); selectArea(); };
    const chosen = () => selection.customers.filter(customer => !selection.omitted.has(customer.id));
    function summary() {
        const count = chosen().length;
        all.checked = count === selection.customers.length;
        all.indeterminate = count > 0 && !all.checked;
        submit.disabled = !count || saving;
        ui('group-count').textContent = 'Klienci: ' + count + ' z ' + selection.customers.length;
    }
    all.onchange = () => {
        for (const box of list.querySelectorAll('input')) {
            box.checked = all.checked;
            if (box.checked) selection.omitted.delete(+box.value);
            else selection.omitted.add(+box.value);
        }
        summary();
    };
    list.onchange = e => {
        const box = e.target;
        if (box.checked) selection.omitted.delete(+box.value);
        else selection.omitted.add(+box.value);
        summary();
    };
    ui('review').onclick = ui('area-start').onclick = () => {
        if (!selection?.customers?.length || dialog.open) return;
        error.textContent = '';
        list.replaceChildren();
        for (const customer of selection.customers) {
            const row = document.createElement('label'), box = document.createElement('input');
            box.type = 'checkbox';
            box.value = customer.id;
            box.checked = !selection.omitted.has(customer.id);
            const pcs = customer.computers.map(pc => [pc.name,pc.location].filter(Boolean).join(' · '));
            row.append(box, customer.name + ' (#' + customer.id + ') · ' + pcs.join(', '));
            list.append(row);
        }
        summary();
        dialog.showModal();
        list.scrollTop = 0;
    };
    ui('group-return').onclick = () => dialog.close();
    dialog.oncancel = e => { if (saving) e.preventDefault(); };
    submit.onclick = () => form.requestSubmit();
    form.onsubmit = async e => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (saving || !chosen().length) return;
        const name = ui('group-name').value.trim(), description = ui('group-description').value.trim();
        if (!/^[._0-9\p{L}-]+$/u.test(name)) {
            error.textContent = 'Podaj nazwę bez spacji. Dozwolone znaki to litery, cyfry, kropki, myślniki i podkreślenia.';
            return;
        }
        const members = JSON.stringify(Object.fromEntries(chosen().flatMap(customer => customer.computers.map(pc => [pc.id, pc.groupVersion]))));
        saving = true;
        for (const control of form.elements) control.disabled = true;
        error.textContent = 'Zapisywanie grupy…';
        let groupId;
        try {
            const response = await fetch('?m=geomap&data=createcustomergroup', {
                method:'POST', cache:'no-store', body:new URLSearchParams({name,description,members})
            });
            if (response.status === 403) { error.textContent = 'Sprawdź uprawnienia do grup i wybranych klientów.'; return; }
            const result = await response.json();
            if (!response.ok || !result.id) {
                error.textContent = result.reason === 'name' ? 'Grupa o tej nazwie już istnieje. Wybierz inną nazwę.'
                    : result.reason === 'changed' ? 'Dane komputerów zmieniły się. Anuluj wybór i odśwież mapę.'
                    : 'Nie utworzono grupy. Sprawdź dane i spróbuj ponownie.';
                return;
            }
            groupId = result.id;
            error.textContent = 'Sprawdzanie grupy w LMS…';
            const check = await fetch('?m=geomap&data=verifycustomergroup', {
                method:'POST', cache:'no-store',
                body:new URLSearchParams({id:groupId,receipt:result.receipt})
            });
            const confirmed = await check.json();
            if (!check.ok || confirmed.verified !== true || confirmed.id !== groupId || confirmed.count !== chosen().length) {
                throw new Error('Unverified group');
            }
            dialog.close();
            stop();
            panel('Utworzono grupę klientów');
            append('p', name + ' (#' + groupId + ') · dodano klientów: ' + confirmed.count);
            append('a','Otwórz grupę w LMS ↗').href = '?m=customergroupinfo&id=' + result.id;
            append('p','');
            append('a','Klienci → Grupy ↗').href = '?m=customergrouplist';
        } catch {
            error.textContent = (groupId ? 'Nie potwierdzono grupy #' + groupId + ' i jej składu.' : 'Nie potwierdzono zapisu.')
                + ' Przed ponowną próbą sprawdź ';
            const link = document.createElement('a');
            link.href = '?m=customergrouplist';
            link.target = '_blank';
            link.rel = 'noopener';
            link.textContent = 'Klienci → Grupy';
            error.append(link);
        } finally {
            saving = false;
            for (const control of form.elements) control.disabled = false;
            if (selection) summary();
        }
    };
}
function controls() {
    setInterval(() => { if (gpon && !document.hidden) updateAges(); }, 1000);
    document.addEventListener('visibilitychange', updateAges);
    assignmentReport();
    ui('cluster').disabled = false;
    ui('cluster').onchange = () => {
        if (flat) flat.redraw();
        else map.getSource('objects').setClusterOptions({cluster:ui('cluster').checked});
        remember();
    };
    ui('pc').onchange = () => refresh(true);
    ui('access').onchange = () => { display(); remember(); };
    ui('mode').onclick = () => {
        layers(true);
        refresh(true, !gpon);
    };
    ui('list').onclick = () => results('ONT', ontKeys());
    ui('csv').onclick = exportArea;
    ui('gpon').onchange = e => {
        if (e.target === ui('olt')) ui('port').value = '';
        if (e.target === ui('activity')) ui('reason').value = '';
        closePanel();
        updateFilters();
        display();
        if (e.target === ui('olt') || e.target === ui('port')) fit();
    };
    ui('reload').onclick = () => refresh(true);
    ui('fit').onclick = () => { if (network) { closePanel(); fit(); } };
    ui('close').onclick = closePanel;
    ui('query').oninput = () => { if (network) search(); };
    ui('missing').onclick = () => {
        if (network) results('Bez GPS', Object.keys(network.points).filter(k => !network.points[k].xy && matches(network.points[k])));
    };
    function layers(open) {
        ui('panel').hidden = !open;
        ui('layers').setAttribute('aria-expanded', String(open));
    }
    layers(root.clientWidth > 720);
    toolsInit(layers);
    groupTools(layers);
    ui('layers').onclick = () => { closePanel(); layers(ui('panel').hidden); };
    ui('full').onclick = async () => {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await root.requestFullscreen();
        } catch { root.classList.toggle('expanded'); }
    };
    for (const c of checks) {
        if (Array.isArray(saved.layers)) c.checked = saved.layers.includes(c.value);
        c.onchange = () => { if (network) display(); remember(); };
    }
    if (flat) map.events.register('moveend', map, remember);
    else {
        map.on('moveend', remember);
        map.on('click', e => {
            if (selection) selectArea(e.lngLat.toArray());
            else if (editing) previewGps(e.lngLat.toArray());
            else if (measuring) { path.push(e.lngLat.toArray()); redrawPath(); }
            else if (network) inspect(e);
        });
    }
    const auto = ui('auto');
    let timer;
    function scheduleRefresh() {
        clearInterval(timer);
        const seconds = Number(auto.value);
        if (seconds) {
            timer = setInterval(() => {
                if (network && !document.hidden) refresh(false);
            }, seconds * 1000);
        }
    }
    try {
        const interval = localStorage.getItem('lms.geo.refresh');
        if ([...auto.options].some(option => option.value === interval)) auto.value = interval;
    } catch {}
    auto.onchange = () => {
        scheduleRefresh();
        try { localStorage.setItem('lms.geo.refresh', auto.value); } catch {}
    };
    scheduleRefresh();
}

async function start() {
    library = await import(asset('map'));
    stage = 'inicjalizacja WebGL 2';
    library.setWorkerUrl(asset('worker'));
    map = new library.Map({
        container:ui('map'), center:saved.center || [19.3,52.1], zoom:saved.zoom ?? 5, maxZoom:20,
        style:{version:8, sources:{osm:{type:'raster', tileSize:256, maxzoom:19,
            tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}},
            layers:[{id:'base', type:'raster', source:'osm'}]}
    });
    stage = 'kontrolki mapy';
    map.addControl(new library.NavigationControl());
    map.addControl(new library.ScaleControl());
    if (window.ResizeObserver) new ResizeObserver(() => map.resize()).observe(root);
    map.on('error', event => {
        console.error(event.error);
        if (event.sourceId === 'ortho') {
            message('Nie udało się pobrać ortofotomapy GUGiK. Wybierz OpenStreetMap w warstwach.');
        } else if (event.sourceId === 'osm') {
            tileError = true;
            message('Nie udało się pobrać podkładu OpenStreetMap.');
        } else message('Błąd renderowania mapy. Odśwież stronę.');
    });
    map.once('style.load', () => {
        map.addSource('ortho',{type:'raster',tileSize:256, maxzoom:20,
            tiles:[orthoUrl + '{bbox-epsg-3857}'], attribution:credit});
        map.addLayer({id:'ortho',type:'raster',source:'ortho',layout:{visibility:'none'}});
        map.addSource('routes', {type:'geojson', data:collection([])});
        map.addSource('objects', {type:'geojson', data:collection([]), cluster:ui('cluster').checked, clusterMaxZoom:15, clusterRadius:36});
        map.addLayer({id:'wire', source:'routes', type:'line', filter:['!=',['get','medium'],1],
            paint:{'line-width':['get','width'],'line-color':['match',['get','medium'],2,'#813acb','#2563bc']}});
        map.addLayer({id:'radio', source:'routes', type:'line', filter:['==',['get','medium'],1],
            paint:{'line-width':['get','width'],'line-color':'#c25b09','line-dasharray':[3,2]}});
        map.addLayer({id:'groups', source:'objects', type:'circle', filter:['has','point_count'],
            paint:{'circle-color':'#0b5964','circle-radius':['step',['get','point_count'],13,10,16,100,20,1000,24,10000,29,100000,34],
                'circle-stroke-width':4,'circle-stroke-color':'#91d6cf'}});
        map.addLayer({id:'single', source:'objects', type:'circle', filter:['!', ['has','point_count']],
            paint:{'circle-color':['match',['get','status'],'pc','#7a36ae',['node','olt'],'#235bb3',['online','good'],'#008662',
                ['offline','poor'],'#cf3348','warning','#e5a100','#738198'],
                'circle-radius':['match',['get','status'],['node','olt'],11,7],'circle-stroke-width':2,'circle-stroke-color':'#fff'}});
        map.addLayer({id:'group-count', source:'objects', type:'symbol', filter:['has','point_count'],
            layout:{'text-field':['to-string',['get','point_count']], 'text-font':['Arial Bold'],
                'text-size':14, 'text-allow-overlap':true, 'text-ignore-placement':true},
            paint:{'text-color':'#ffffff'}});
        map.addSource('measurement',{type:'geojson',data:collection([])});
        map.addLayer({id:'ruler-line',source:'measurement',type:'line',paint:{'line-color':'#ee3364','line-width':4}});
        map.addLayer({id:'ruler-dot',source:'measurement',type:'circle',filter:['==',['geometry-type'],'Point'],
            paint:{'circle-radius':5,'circle-color':'#ee3364','circle-stroke-width':2,'circle-stroke-color':'white'}});
        controls();
        refresh(true);
    });
}
// Use the OpenLayers library shipped with LMS if the GL renderer cannot start.
async function startFlat() {
    if (!window.OpenLayers) await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'js/OpenLayers/OpenLayers.js';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Brak js/OpenLayers/OpenLayers.js'));
        document.head.append(script);
    });
    const ol = window.OpenLayers;
    const wgs = new ol.Projection('EPSG:4326');
    const mercator = new ol.Projection('EPSG:900913');
    const project = xy => new ol.LonLat(...xy).transform(wgs, mercator);
    const point = xy => {
        const pos = project(xy);
        return new ol.Geometry.Point(pos.lon, pos.lat);
    };
    const layer = new ol.Layer.Vector('LMS');
    const ruler = new ol.Layer.Vector('Pomiar');
    const ortho = new ol.Layer.OSM('GUGiK', orthoUrl, {numZoomLevels:20, attribution:credit});
    ortho.getURL = bounds => orthoUrl + bounds.toBBOX(4);
    ortho.events.register('tileerror',ortho,() => message('Błąd pobierania ortofotomapy GUGiK.'));
    map = new ol.Map(ui('map'), {controls:[new ol.Control.Navigation(), new ol.Control.Attribution()]});
    map.addLayers([new ol.Layer.OSM('OSM', 'https://tile.openstreetmap.org/${z}/${x}/${y}.png',
        {numZoomLevels:20, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}), ortho, layer, ruler]);
    const osm = map.baseLayer;
    map.events.register('click',map,e => {
        if (selection) return selectArea(flat.unproject(e.xy.x,e.xy.y));
        if (!measuring && !editing) {
            if (highlighted !== null && !layer.getFeatureFromEvent(e)) closePanel();
            return;
        }
        const pos = map.getLonLatFromPixel(e.xy).transform(mercator,wgs);
        if (editing) return previewGps([pos.lon,pos.lat]);
        path.push([pos.lon,pos.lat]);
        redrawPath();
    });
    map.setCenter(project(saved.center || [19.3,52.1]), Math.min(19, Math.round(saved.zoom ?? 5)));
    const zoom = new ol.Control.Zoom();
    map.addControl(zoom);
    zoom.moveTo(new ol.Pixel(Math.max(0, ui('map').clientWidth - 44), 10));
    const select = new ol.Control.SelectFeature(layer, {onSelect: item => {
        const {keys, index} = item.attributes;
        select.unselect(item);
        if (!keys) inspectLink(index);
        else if (keys.length === 1) details(keys[0]);
        else if (item.attributes.expand) map.setCenter(project(item.attributes.xy), Math.min(16, map.getZoom() + 3));
        else results('W tej lokalizacji', keys);
    }});
    map.addControl(select);
    select.activate();
    if (window.ResizeObserver) new ResizeObserver(() => map.updateSize()).observe(ui('map'));
    let lastPoints = [], lastLines = [];
    flat = {
        redraw() { this.draw(lastPoints, lastLines); },
        basemap(useOrtho) { map.setBaseLayer(useOrtho ? ortho : osm); },
        unproject(x,y) {
            const p = map.getLonLatFromPixel(new ol.Pixel(x,y)).transform(mercator,wgs);
            return [p.lon,p.lat];
        },
        selectEnabled(enabled) { if (enabled) select.activate(); else select.deactivate(); },
        drawPath(coords) {
            ruler.destroyFeatures();
            const features = coords.map(xy => new ol.Feature.Vector(point(xy), {}, {
                pointRadius:5, strokeWidth:2, strokeColor:'#ffffff', fillColor:'#ee3364', fillOpacity:1
            }));
            if (coords.length > 1) features.unshift(new ol.Feature.Vector(
                new ol.Geometry.LineString(coords.map(point)), {}, {strokeColor:'#ee3364',strokeWidth:4}));
            ruler.addFeatures(features);
        },
        center() {
            const pos = map.getCenter().clone().transform(mercator, wgs);
            return [pos.lon, pos.lat];
        },
        locate(xy) { map.setCenter(project(xy), 17); },
        pixel(xy) { return map.getPixelFromLonLat(project(xy)); },
        fit(rows) {
            if (!rows.length) return;
            const bounds = new ol.Bounds();
            for (const row of rows) bounds.extend(project(row.xy));
            map.setCenter(bounds.getCenterLonLat(), Math.min(16, map.getZoomForExtent(bounds.scale(1.2))));
        },
        draw(points, lines) {
            lastPoints = points;
            lastLines = lines;
            layer.destroyFeatures();
            const features = lines.map(({geometry, properties}) => new ol.Feature.Vector(
                new ol.Geometry.LineString(geometry.coordinates.map(point)), properties, {
                    strokeColor:['#2563bc','#c25b09','#813acb'][properties.medium],
                    strokeWidth:properties.width, strokeDashstyle:properties.medium === 1 ? 'dash' : 'solid'
                }));
            const colors = {node:'#235bb3', online:'#008662', offline:'#cf3348', unknown:'#738198',
                pc:'#7a36ae', olt:'#235bb3', good:'#008662', warning:'#e5a100', poor:'#cf3348'};
            const sites = new Map();
            const cluster = !selection && ui('cluster').checked;
            const cell = cluster && map.getZoom() <= 15 ? 44 * map.getResolution() : 0;
            for (const {geometry, properties} of points) {
                const xy = geometry.coordinates;
                const pos = cell && project(xy);
                const id = cell ? Math.floor(pos.lon / cell) + ':' + Math.floor(pos.lat / cell) : xy.join(',');
                if (!sites.has(id)) sites.set(id, {xy, keys:[], status:properties.status});
                const site = sites.get(id);
                site.keys.push(properties.key);
                if (cell && site.keys.length > 1) {
                    site.xy = site.xy.map((v,i) => v + (xy[i] - v) / site.keys.length);
                }
            }
            for (const {xy, keys, status} of sites.values()) {
                const group = cluster && keys.length > 1;
                features.push(new ol.Feature.Vector(point(xy), {keys, xy, expand:group && !!cell}, {
                    pointRadius:group ? Math.max(13, 4 + String(keys.length).length * 5) : 7, fillColor:group ? '#0b5964' : colors[status],
                    fillOpacity:1, strokeWidth:2, strokeColor:'#fff', cursor:'pointer',
                    label:group ? String(keys.length) : '', fontColor:'#fff', fontSize:'14px',
                    fontWeight:'bold', fontFamily:'Arial, sans-serif', labelSelect:true
                }));
            }
            layer.addFeatures(features);
        }
    };
    map.events.register('zoomend', map, () => { if (ui('cluster').checked) flat.redraw(); });
    controls();
    await refresh(true);
}

start().catch(async error => {
    console.error(error);
    const diagnostic = ui('diagnostic');
    diagnostic.hidden = false;
    const reason = stage + ' · ' + String(error.message || error).slice(0, 260);
    diagnostic.textContent = 'Tryb awaryjny 2D · ' + reason;
    try {
        if (map) map.remove();
        ui('map').replaceChildren();
        await startFlat();
    } catch (fallbackError) {
        console.error(fallbackError);
        diagnostic.textContent = reason;
        message('Błąd trybu 2D: ' + fallbackError.message);
    }
});
