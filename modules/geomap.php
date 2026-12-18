<?php

$rootDir = dirname(__DIR__);
if (isset($_GET['asset'])) {
    $assets = array(
        'map' => 'vendor/package/dist/maplibre-gl.mjs',
        'worker' => 'vendor/package/dist/maplibre-gl-worker.mjs',
        'base' => 'vendor/package/dist/maplibre-gl.css',
        'style' => 'css/geomap.css',
        'app' => 'js/geomap.mjs',
    );
    $key = $_GET['asset'];
    if (!is_string($key) || !isset($assets[$key])) {
        http_response_code(404);
        exit;
    }
    if (!is_readable($rootDir . '/' . $assets[$key])) {
        http_response_code(404);
        exit;
    }
    header('Content-Type: ' . (substr($assets[$key], -4) === '.css' ? 'text/css' : 'text/javascript') . '; charset=utf-8');
    header('Cache-Control: private, no-cache');
    readfile($rootDir . '/' . $assets[$key]);
    exit;
}

if (isset($_GET['data'])) {
    require_once $rootDir . '/lib/GeoMapData.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: private, no-store');
    $geo = new GeoMapData($DB, (int) ConfigHelper::getConfig('phpui.lastonline_limit', 300));
    $hasComputers = Auth::GetCurrentUser() && !empty($rights)
        && AccessRights::getInstance()->checkRights('nodeinfo', $rights)
        && AccessRights::getInstance()->checkRights('nodelist', $rights);
    $canSetGps = $hasComputers && AccessRights::getInstance()->checkRights('nodeedit', $rights);
    $gpsKey = $SESSION->get('geomap_gps_key');
    $canGroup = $hasComputers && $gpsKey
        && AccessRights::getInstance()->checkRights('customerinfo', $rights)
        && AccessRights::getInstance()->checkRights('customergroupadd', $rights)
        && AccessRights::getInstance()->checkRights('customergroup', $rights);
    $groupKey = $canGroup ? hash_hmac('sha256', 'customergroup', $gpsKey) : null;
    if ($_GET['data'] === 'createcustomergroup' || $_GET['data'] === 'verifycustomergroup') {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !$canGroup) {
            http_response_code(403);
            exit;
        }
        $result = $_GET['data'] === 'verifycustomergroup'
            ? $geo->verifyGroup($_POST, $groupKey)
            : $geo->createCustomerGroup($_POST, $groupKey, $LMS);
        http_response_code($result['status']);
        echo json_encode($result, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
        exit;
    }
    $editKeys = array();
    if ($gpsKey && Auth::GetCurrentUser() && !empty($rights)) {
        foreach (array('node' => 'netnodeedit', 'device' => 'netdevedit', 'link' => 'netlinkpoints') as $kind => $permission) {
            if (AccessRights::getInstance()->checkRights($permission, $rights)) {
                $editKeys[$kind] = $gpsKey;
            }
        }
    }
    if ($_GET['data'] === 'saveinfra') {
        $id = filter_var($_POST['id'] ?? null, FILTER_VALIDATE_INT);
        $kind = $_POST['kind'] ?? '';
        if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !$id || $id < 1 || !is_string($kind) || empty($editKeys[$kind])
            || !is_string($_POST['version'] ?? null) || !is_string($_POST['geometry'] ?? null)) {
            http_response_code(403);
            exit;
        }
        $status = $geo->saveInfrastructure($kind, $id, $_POST, $gpsKey, $SYSLOG ?? null);
        http_response_code($status);
        echo json_encode(array('saved' => $status === 200));
        exit;
    }
    if ($_GET['data'] === 'savegps') {
        $id = filter_var($_POST['id'] ?? null, FILTER_VALIDATE_INT);
        $version = $_POST['version'] ?? '';
        if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !$canSetGps || !$gpsKey || !$id || $id < 1
            || !is_string($version) || !$LMS->NodeExists($id)) {
            http_response_code(403);
            exit;
        }
        $status = $geo->saveComputerGps($id, $_POST, $gpsKey, Auth::GetCurrentUser(), $SYSLOG ?? null);
        http_response_code($status);
        echo json_encode(array('saved' => $status === 200));
        exit;
    }
    require_once $rootDir . '/lib/GeoMapReadings.php';
    $store = new GeoMapReadings($DB);
    $mode = $store->installed() ? $store->mode() : null;
    $standalone = $mode === 'standalone';
    $dasan = !$standalone && LMSPluginManager::isPluginEnabled('gpon-dasan');
    $monitor = $dasan && !empty($rights) && AccessRights::getInstance()->checkRights('gpondasanmonitor', $rights);
    $hasGpon = Auth::GetCurrentUser() && !empty($rights) && ($monitor
        || (($standalone || $mode === 'dasan' || $dasan) && AccessRights::getInstance()->checkRights('geomapgpon', $rights)));
    $hasReport = $monitor && $hasComputers && AccessRights::getInstance()->checkRights('customerinfo', $rights);
    if ($_GET['data'] === 'assignments') {
        if (!$hasReport) {
            http_response_code(403);
            exit;
        }
        echo json_encode(array('customers' => $geo->multipleAssignments(),
            'canEdit' => AccessRights::getInstance()->checkRights('gpondasanonuedit', $rights)),
            JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
        exit;
    } elseif ($_GET['data'] === 'gpon') {
        if (!$hasGpon) {
            http_response_code(403);
            exit;
        }
        // Check the small metadata row before loading ONTs, positions and computers.
        $revision = hash('sha256', json_encode(array($mode, $mode ? $store->revision() : '',
            $hasComputers, $canSetGps, $canGroup, $monitor, $hasReport, $dasan,
            ($_GET['computers'] ?? '') === '1', LMSGeoMapPlugin::PLUGIN_SOFTWARE_VERSION)));
        if (($_GET['revision'] ?? '') === $revision) {
            http_response_code(204);
            exit;
        }
        $cache = $mode ? $store->load() : array();
        $result = $geo->gpon($cache, $hasComputers, $standalone);
        $result['revision'] = $revision;
        $result['dasanLinks'] = $dasan;
    } elseif ($_GET['data'] === 'status') {
        $result = $geo->status();
    } else {
        $result = $geo->network($editKeys);
        $result['canAdd'] = !empty($rights) && AccessRights::getInstance()->checkRights('netdevadd', $rights);
        $result['history'] = !empty($SYSLOG) && !empty($rights) && AccessRights::getInstance()->checkRights('archiveview', $rights);
    }
    $result['hasGpon'] = (bool) $hasGpon;
    $result['hasMonitor'] = (bool) $monitor;
    $result['hasReport'] = (bool) $hasReport;
    $result['hasComputers'] = (bool) $hasComputers;
    $result['canGroup'] = (bool) $canGroup;
    if ($hasComputers && ($_GET['computers'] ?? '') === '1') {
        $geo->addComputers($result, $canSetGps ? $gpsKey : null, $groupKey);
    }
    echo json_encode($result, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    exit;
}

if (!$SESSION->get('geomap_gps_key')) {
    $SESSION->save('geomap_gps_key', bin2hex(random_bytes(32)));
}
$layout['pagetitle'] = 'Geo Mapa';
$SMARTY->assign('geoMapVersion', LMSGeoMapPlugin::PLUGIN_SOFTWARE_VERSION);
$SMARTY->display('geomap.html', null, 'geomap-' . LMSGeoMapPlugin::PLUGIN_SOFTWARE_VERSION);
