<?php
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/../lib/GeoMapCollector.php';

$session = new class {
    public function walk($oid)
    {
        $values = array(2=>'INTEGER: 2', 16=>'INTEGER: -277', 21=>'INTEGER: -271',
            18=>'STRING: "test"', 4=>'Hex-STRING: 41 42 43 44 01 02 03 04', 45=>'INTEGER: 3');
        $column = substr($oid, strlen(GeoMapCollector::ENTRY));
        return array($oid . '.5.6' => $values[$column]);
    }
};
$cache = GeoMapCollector::collect(array(1=>array()), array(), function () use ($session) {
    return GeoMapCollector::poll($session, array());
});
$entry = $cache['olts'][1]['5.6'];
if ($entry['signal'] !== '-27.7dBm' || $entry['olt_signal'] !== '-27.1dBm'
    || $entry['serial'] !== 'ABCD01020304' || $entry['status'] !== 'active(2)'
    || $entry['deactivation_reason'] !== 'LOSi' || $cache['failed']) {
    throw new RuntimeException('Invalid SLE-GPON-MIB conversion');
}
$cache['olts'][1]['5.6']['time'] = 10001;
$failed = GeoMapCollector::collect(array(1=>array()), $cache, function () {
    return array();
});
if ($failed['failed'] !== array(1) || $failed['olts'] !== $cache['olts']) {
    throw new RuntimeException('Lost previous readings on timeout');
}
echo "OK\n";
