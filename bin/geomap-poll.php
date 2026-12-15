<?php
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
$options = getopt('', array('config:', 'olts:', 'help'));
foreach (array_slice($argv, 1) as $argument) {
    if (substr($argument, 0, 2) === '--' && !array_key_exists(explode('=', substr($argument, 2), 2)[0], $options)) {
        geomapFail('Nieznana lub niepełna opcja. Użyj --help.');
    }
}
if (isset($options['help'])) {
    echo "php geomap-poll.php [--config=/etc/lms/lms.ini] [--olts=/etc/lms/geomap.json]\n";
    exit;
}
function geomapFail($message, $code = 1)
{
    fwrite(STDERR, $message . PHP_EOL);
    exit($code);
}

define('CONFIG_FILE', $options['config'] ?? '/etc/lms/lms.ini');
$CONFIG = @parse_ini_file(CONFIG_FILE, true);
if (!$CONFIG) {
    geomapFail('Nie można odczytać konfiguracji LMS.');
}
define('SYS_DIR', $CONFIG['directories']['sys_dir'] ?? dirname(__DIR__, 3));
define('LIB_DIR', $CONFIG['directories']['lib_dir'] ?? SYS_DIR . '/lib');
define('CACHE_DIR', $CONFIG['directories']['cache_dir'] ?? SYS_DIR . '/cache');
require_once SYS_DIR . '/vendor/autoload.php';
require_once __DIR__ . '/../lib/GeoMapReadings.php';
require_once __DIR__ . '/../lib/GeoMapCollector.php';

try {
    $db = LMSDB::getInstance();
    $store = new GeoMapReadings($db);
    if (!$store->installed()) {
        geomapFail('Brak tabeli geomap_ont_readings. Otwórz LMS z włączoną wtyczką Geo Mapa, aby utworzyć tabelę.');
    }
    if (!extension_loaded('snmp') || !extension_loaded('mbstring')) {
        geomapFail('Wymagane rozszerzenia PHP CLI: snmp i mbstring.');
    }
    $lock = @fopen(CACHE_DIR . '/gpondasanmonitor.json.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        geomapFail('Trwa inny odczyt lub brak dostępu do blokady w CACHE_DIR.', 75);
    }
    $mode = isset($options['olts']) ? 'standalone' : 'dasan';
    if ($store->mode() && $store->mode() !== $mode) {
        geomapFail('Wybrany tryb nie zgadza się z istniejącymi odczytami.');
    }
    $olts = array();
    if ($mode === 'standalone') {
        $file = @file_get_contents($options['olts']);
        $list = json_decode((string) $file, true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($list)) {
            geomapFail('Nieprawidłowa lista OLT.');
        }
        foreach ($list as $olt) {
            $id = (int) ($olt['device_id'] ?? 0);
            if ($id < 1 || isset($olts[$id]) || !$db->GetOne('SELECT id FROM netdevices WHERE id = ?', array($id))
                || !is_array($olt['nodes'] ?? array()) || !is_array($olt['ports'] ?? array())) {
                geomapFail('Sprawdź device_id, ports i nodes w konfiguracji OLT.');
            }
            $olts[$id] = $olt;
        }
    } else {
        if (!$db->ResourceExists('gpondasanolts', LMSDB::RESOURCE_TYPE_TABLE)) {
            geomapFail('Brak tabel Dasana. Podaj --olts=/etc/lms/geomap.json.');
        }
        foreach ($db->GetAll('SELECT * FROM gpondasanolts') ?: array() as $olt) {
            $olts[$olt['id']] = $olt;
        }
        if ($db->ResourceExists('gpondasanoltports', LMSDB::RESOURCE_TYPE_TABLE)) {
            foreach ($db->GetAll('SELECT gponoltid, numport FROM gpondasanoltports') ?: array() as $port) {
                if (isset($olts[$port['gponoltid']])) {
                    $olts[$port['gponoltid']]['ports'][] = $port['numport'];
                }
            }
        }
    }
    if (!$olts) {
        geomapFail('Brak OLT do odczytu.');
    }
    $cache = GeoMapCollector::collect($olts, $store->load(), function ($olt) {
        $session = GeoMapCollector::connect($olt);
        return GeoMapCollector::poll($session, $olt['ports'] ?? array());
    });
    if ($mode === 'standalone') {
        foreach ($olts as $id => $olt) {
            $nodes = array_change_key_case($olt['nodes'] ?? array(), CASE_UPPER);
            foreach ($cache['olts'][$id] as $key => $entry) {
                $serial = strtoupper($entry['serial'] ?? '');
                $cache['olts'][$id][$key]['node_id'] = $serial === '' ? 0 : (int) ($nodes[$serial] ?? 0);
            }
        }
    }
    $store->save($cache, $mode);
    printf("OLT: %d, ONT w bazie: %d, OLT z błędami: %s\n", count($olts),
        array_sum(array_map('count', $cache['olts'])), implode(',', $cache['failed']) ?: '-');
    exit($cache['failed'] ? 2 : 0);
} catch (Throwable $e) {
    geomapFail('Błąd kolektora (' . get_class($e) . ', ' . basename($e->getFile()) . ', wiersz ' . $e->getLine() . ').');
}
