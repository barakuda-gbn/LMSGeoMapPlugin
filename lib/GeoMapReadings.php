<?php

final class GeoMapReadings
{
    private $db;

    public function __construct($db)
    {
        $this->db = $db;
    }

    public function installed()
    {
        return $this->db->ResourceExists('geomap_ont_readings', LMSDB::RESOURCE_TYPE_TABLE);
    }

    // One metadata row and the measurements are read in a single snapshot.
    public function mode()
    {
        return $this->db->GetOne('SELECT onu_key FROM geomap_ont_readings WHERE olt_id = 0');
    }

    public function revision()
    {
        $payload = $this->db->GetOne('SELECT payload FROM geomap_ont_readings WHERE olt_id = 0');
        return $payload ? hash('sha256', $payload) : '';
    }

    public function load()
    {
        $cache = array();
        foreach ($this->db->GetAll('SELECT * FROM geomap_ont_readings') ?: array() as $row) {
            $value = json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
            if (!$row['olt_id']) {
                $cache += $value;
            } else {
                $value['time'] = (int) $row['read_at'];
                $cache['olts'][$row['olt_id']][$row['onu_key']] = $value;
            }
        }
        return $cache;
    }

    // Both writers hold the same local lock from before load() until after commit.
    public function save($cache, $mode, $previous = null)
    {
        $olts = $cache['olts'] ?? array();
        unset($cache['olts']);
        // A partial refresh can change a reading without changing the batch timestamp.
        $cache['revision'] = bin2hex(random_bytes(16));
        $batch = array();
        if ($this->db->BeginTrans() === false) {
            throw new RuntimeException('Błąd transakcji.');
        }
        try {
            if ($previous === null && $this->db->Execute('DELETE FROM geomap_ont_readings') === false) {
                throw new RuntimeException('Błąd wymiany odczytów.');
            }
            if ($previous === null) {
                $this->write(array(0, $mode, (int) ($cache['time'] ?? 0), $this->encode($cache)));
            } elseif ($this->db->Execute('UPDATE geomap_ont_readings SET payload = ? WHERE olt_id = 0 AND onu_key = ?',
                array($this->encode($cache), $mode)) != 1) {
                throw new RuntimeException('Błąd aktualizacji wersji odczytów.');
            }
            foreach ($olts as $id => $entries) {
                foreach ($entries as $key => $entry) {
                    if ($previous !== null) {
                        if (($previous['olts'][$id][$key] ?? null) === $entry) {
                            continue;
                        }
                        if ($this->db->Execute('DELETE FROM geomap_ont_readings WHERE olt_id = ? AND onu_key = ?',
                            array($id, $key)) === false) {
                            throw new RuntimeException('Błąd aktualizacji ONT.');
                        }
                    }
                    $stamp = $entry['time'] ?? $cache['time'] ?? 0;
                    unset($entry['time']);
                    array_push($batch, (int) $id, (string) $key, (int) $stamp, $this->encode($entry));
                    if (count($batch) >= 400) {
                        $this->write($batch);
                        $batch = array();
                    }
                }
            }
            if ($batch) {
                $this->write($batch);
            }
            if ($this->db->CommitTrans() === false) {
                throw new RuntimeException('Błąd zatwierdzania odczytów.');
            }
        } catch (Throwable $e) {
            $this->db->RollbackTrans();
            throw $e;
        }
    }

    private function encode($data)
    {
        return json_encode($data, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
    }

    private function write($values)
    {
        $size = intdiv(count($values), 4);
        $sql = 'INSERT INTO geomap_ont_readings (olt_id, onu_key, read_at, payload) VALUES '
            . implode(',', array_fill(0, $size, '(?,?,?,?)'));
        if ($this->db->Execute($sql, $values) != $size) {
            throw new RuntimeException('Błąd zapisu odczytów.');
        }
    }
}
