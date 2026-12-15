<?php

// Numeric SLE-GPON-MIB OIDs and conversions compatible with gpondasanmonitor.
final class GeoMapCollector
{
    const ENTRY = '.1.3.6.1.4.1.6296.101.23.3.1.1.';
    const FIELDS = array('status'=>2, 'description'=>18, 'serial'=>4, 'signal'=>16,
        'olt_signal'=>21, 'deactivation_reason'=>45);

    public static function connect($olt)
    {
        $versions = array(1 => SNMP::VERSION_1, 2 => SNMP::VERSION_2c, 3 => SNMP::VERSION_3);
        $version = (int) ($olt['snmp_version'] ?? 0);
        $user = $olt[$version === 3 ? 'snmp_username' : 'snmp_community'] ?? '';
        if (!isset($versions[$version]) || empty($olt['snmp_host']) || $user === '') {
            throw new RuntimeException('Niepełna konfiguracja SNMP.');
        }
        $session = new SNMP($versions[$version], $olt['snmp_host'], $user, 1000000, 1);
        $session->oid_output_format = SNMP_OID_OUTPUT_NUMERIC;
        $session->valueretrieval = SNMP_VALUE_LIBRARY;
        if ($version === 3 && !$session->setSecurity($olt['snmp_sec_level'], $olt['snmp_auth_protocol'] ?? '',
            $olt['snmp_password'] ?? '', $olt['snmp_privacy_protocol'] ?? '',
            ($olt['snmp_privacy_passphrase'] ?? '') ?: ($olt['snmp_password'] ?? ''))) {
            throw new RuntimeException('Błąd SNMPv3.');
        }
        return $session;
    }

    public static function poll($session, $ports)
    {
        $entries = array();
        foreach (self::FIELDS as $field => $column) {
            $oid = self::ENTRY . $column;
            $values = @$session->walk($oid) ?: array();
            if (!$values && $ports) {
                foreach ($ports as $port) {
                    $values += @$session->walk($oid . '.' . (int) $port) ?: array();
                }
            }
            foreach ($values as $key => $raw) {
                if (preg_match('/\.(\d+\.\d+)$/D', $key, $matches)) {
                    $value = self::normalize($field, $raw);
                    if ($value !== '') {
                        $entries[$matches[1]][$field] = $value;
                    }
                }
            }
            if ($field === 'status' && !$entries) {
                break;
            }
        }
        return $entries;
    }

    public static function collect($olts, $previous, $reader)
    {
        $cache = array('olts'=>array(), 'counts'=>array(), 'failed'=>array());
        foreach ($olts as $id => $olt) {
            try {
                $entries = $reader($olt);
            } catch (Throwable $e) {
                $entries = array();
            }
            $stamp = time();
            $counts = array();
            foreach (self::FIELDS as $field => $column) {
                $counts[$field] = count(array_column($entries, $field));
            }
            $counts['configuration_error'] = $counts['status'] ? '' : 'Brak odczytu statusów SNMP.';
            if (!$counts['status'] || !$counts['signal']) {
                $cache['failed'][] = $id;
            }
            if (!$counts['status']) {
                $entries = $previous['olts'][$id] ?? array();
                $stamp = $previous['time'] ?? 0;
            }
            foreach ($entries as $key => $entry) {
                $entries[$key]['time'] = $entry['time'] ?? $stamp;
            }
            $cache['olts'][$id] = $entries;
            $cache['counts'][$id] = $counts;
        }
        $cache['time'] = time();
        return $cache;
    }

    public static function normalize($field, $value)
    {
        if ($value === false || preg_match('/^No(?: Such| more)/i', $value)) {
            return '';
        }

        if ($field === 'serial' && preg_match('/^Hex-STRING:\s*((?:[a-f0-9]{2}\s*)+)$/iD', $value, $match)) {
            $hex = preg_replace('/\s+/', '', $match[1]);
            $bytes = hex2bin($hex);
            if (preg_match('/^[A-Z0-9]{4}[a-f0-9]{8}$/iD', $bytes)) {
                return strtoupper($bytes);
            }
            if (strlen($bytes) === 8 && preg_match('/^[A-Z0-9]{4}$/iD', substr($bytes, 0, 4))) {
                return strtoupper(substr($bytes, 0, 4) . substr($hex, 8));
            }
            return strtoupper($hex);
        }

        if ($field === 'description' || $field === 'serial') {
            if (strpos($value, 'Hex-STRING: ') === 0) {
                return mb_convert_encoding(pack('H*', preg_replace('/[^0-9a-f]/i', '', substr($value, 12))), 'UTF-8', 'UTF-8');
            }

            if (strpos($value, 'STRING: ') === 0) {
                $value = substr($value, 8);
                if (substr($value, 0, 1) === '"' && substr($value, -1) === '"') {
                    $value = substr($value, 1, -1);
                }
            }

            return mb_convert_encoding($field === 'serial' ? trim($value) : $value, 'UTF-8', 'UTF-8');
        }

        $value = trim(preg_replace('/^(INTEGER|STRING|Gauge32|Counter32):\s*/i', '', $value), ' " ');
        if ($field === 'deactivation_reason') {
            // sleGponOnuDeactiveReason can be returned as a number or an enum.
            $reasons = array(
                1 => 'none', 2 => 'dgi', 3 => 'losi', 4 => 'lofi', 5 => 'sfi', 6 => 'sufi',
                7 => 'loai', 8 => 'loami', 9 => 'loki', 10 => 'adminReset', 11 => 'adminActiveChange',
                12 => 'adminOltConfiguration', 13 => 'adminSlotRestart', 14 => 'adminSlotRemove',
                15 => 'adminRogueOnuCandidate', 16 => 'adminRogueOnu', 17 => 'adminRogueOnuSelfDetectBlock',
                18 => 'adminTxOffOptic', 19 => 'adminDeactivate', 20 => 'adminOltDeactivate',
                21 => 'adminOmccDown', 22 => 'adminSetRedundancy', 23 => 'adminRemoveOnu',
                24 => 'adminServiceMode', 25 => 'adminManualPowerOff', 100 => 'los',
                101 => 'onuDeactReasonRanging', 102 => 'onuDeactReasonPasswdAuthentication',
                103 => 'onuDeactReasonPasswdInconsistency', 104 => 'onuDeactReasonPasswdMismatch',
                105 => 'onuDeactReasonPasswdTimeout', 106 => 'onuDeactReasonPasswdOnuAlarm',
                107 => 'onuDeactReasonPasswdDisableEvent', 255 => 'unknown',
            );
            $labels = array(1 => '', 2 => 'DGi (Power Off)', 3 => 'LOSi', 4 => 'LOFi', 100 => 'LOS', 255 => '');
            foreach ($reasons as $code => $name) {
                if ($value === (string) $code || strcasecmp($value, $name) === 0
                    || strcasecmp($value, $name . '(' . $code . ')') === 0) {
                    return $labels[$code] ?? $name;
                }
            }
            return '';
        }
        if ($field === 'status') {
            $statuses = array(
                0 => 'invalid', 1 => 'inactive', 2 => 'active', 3 => 'running',
                4 => 'activePending', 5 => 'deactivePending', 6 => 'disablePending',
                7 => 'disable', 255 => 'unknown',
            );
            foreach ($statuses as $code => $name) {
                if ($value === (string) $code || strcasecmp($value, $name) === 0
                    || strcasecmp($value, $name . '(' . $code . ')') === 0) {
                    return $name . '(' . $code . ')';
                }
            }

            return '';
        }

        if (preg_match('/^(-?\d+(?:[.,]\d+)?)\s*dBm$/i', $value, $match)) {
            return str_replace(',', '.', $match[1]) . 'dBm';
        }
        if (preg_match('/^-?\d+$/', $value)) {
            return ($value / 10) . 'dBm';
        }

        return '';
    }
}
