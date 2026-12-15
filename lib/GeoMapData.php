<?php

class GeoMapData
{
    private $db;
    private $limit;

    public function __construct($db, $limit)
    {
        $this->db = $db;
        $this->limit = $limit;
    }

    private function coordinates($row)
    {
        if (!is_numeric($row['lon']) || !is_numeric($row['lat'])
            || abs($row['lon']) > 180 || abs($row['lat']) > 85.051129) {
            return null;
        }
        return array((float) $row['lon'], (float) $row['lat']);
    }

    public function status()
    {
        $rows = $this->db->GetAll('SELECT netdev, MAX(lastonline) AS seen
            FROM vnodes WHERE netdev > 0 GROUP BY netdev');
        $now = time();
        $result = array();
        foreach ($rows ?: array() as $row) {
            if ($row['seen']) {
                $result[$row['netdev']] = array(
                    'state' => $now - $row['seen'] > $this->limit ? 'offline' : 'online',
                    'seen' => date('Y-m-d H:i:s', $row['seen']),
                );
            }
        }
        return array('status' => $result, 'time' => date('H:i:s', $now));
    }

    private function signalClass($signal)
    {
        if (!preg_match('/^(-?\d+(?:[.,]\d+)?)\s*dBm$/iD', $signal, $match)) {
            return 'unknown';
        }
        $dbm = (float) str_replace(',', '.', $match[1]);
        if ($dbm < -39) {
            return 'unknown';
        }
        return $dbm >= -25.9 ? 'good' : ($dbm > -28 ? 'warning' : 'poor');
    }

    // Bind the edit token to the session, customer and original GPS values.
    private function gpsVersion($row, $key)
    {
        return hash_hmac('sha256', json_encode(array((int) $row['id'], (int) $row['ownerid'],
            $row['lon'] === null ? null : (float) $row['lon'],
            $row['lat'] === null ? null : (float) $row['lat'])), $key);
    }

    public function saveComputerGps($id, $input, $key, $user, $syslog)
    {
        $lon = filter_var($input['longitude'] ?? null, FILTER_VALIDATE_FLOAT);
        $lat = filter_var($input['latitude'] ?? null, FILTER_VALIDATE_FLOAT);
        if ($lon === false || $lat === false || !is_finite($lon) || !is_finite($lat)
            || abs($lon) > 180 || abs($lat) > 85.051129) {
            return 422;
        }
        $row = $this->db->GetRow('SELECT id, ownerid, longitude AS lon, latitude AS lat
            FROM nodes WHERE id = ? AND ownerid > 0', array($id));
        if (!$row || !hash_equals($this->gpsVersion($row, $key), $input['version'])) {
            return 409;
        }
        $args = array($lon, $lat, $user, $id, $row['ownerid']);
        $where = '';
        foreach (array('longitude' => 'lon', 'latitude' => 'lat') as $column => $field) {
            if ($row[$field] === null) {
                $where .= ' AND ' . $column . ' IS NULL';
            } else {
                $where .= ' AND ' . $column . ' = ?';
                $args[] = $row[$field];
            }
        }
        $changed = $this->db->Execute('UPDATE nodes SET longitude = ?, latitude = ?, modid = ?, moddate = ?NOW?
            WHERE id = ? AND ownerid = ?' . $where, $args);
        if ($changed != 1) {
            return $changed === false || $changed < 0 ? 500 : 409;
        }
        if ($syslog) {
            $syslog->AddMessage(SYSLOG::RES_NODE, SYSLOG::OPER_UPDATE, array(
                SYSLOG::RES_NODE => $id, SYSLOG::RES_USER => $user, SYSLOG::RES_CUST => $row['ownerid'],
                'longitude' => $lon, 'latitude' => $lat,
                'gps_before' => json_encode($this->coordinates($row)), 'gps_after' => json_encode(array($lon,$lat)),
            ));
        }
        return 200;
    }

    public function createCustomerGroup($input, $key, $lms)
    {
        $name = is_string($input['name'] ?? null) ? trim($input['name']) : '';
        $description = is_string($input['description'] ?? null) ? trim($input['description']) : '';
        $members = is_string($input['members'] ?? null) ? json_decode($input['members'], true) : null;
        if (!$key || !is_array($members) || !$members || mb_strlen($name) > 255
            || !preg_match('/^[._0-9\pL-]+$/uD', $name) || mb_strlen($description) > 2000) {
            return array('status' => 422);
        }
        foreach ($members as $id => $version) {
            if (!is_int($id) || $id < 1 || !is_string($version) || strlen($version) !== 64) {
                return array('status' => 422);
            }
        }
        if ($this->db->BeginTrans() === false) {
            return array('status' => 500);
        }
        try {
            if ($this->db->GetOne('SELECT 1 FROM customergroups WHERE name = ?', array($name))) {
                $this->db->RollbackTrans();
                return array('status' => 409, 'reason' => 'name');
            }
            $customers = array();
            ksort($members, SORT_NUMERIC);
            foreach (array_chunk(array_keys($members), 500) as $ids) {
                $rows = $this->db->GetAll('SELECT n.id, n.ownerid, n.longitude AS lon, n.latitude AS lat
                    FROM nodes n JOIN customers c ON c.id = n.ownerid AND c.deleted = 0 WHERE n.id IN ? AND n.ownerid > 0
                    AND EXISTS (SELECT 1 FROM vnodes v WHERE v.id = n.id)
                    AND NOT EXISTS (SELECT 1 FROM vcustomerassignments a
                        JOIN excludedgroups e ON e.customergroupid = a.customergroupid
                        WHERE e.userid = lms_current_user() AND a.customerid = n.ownerid)
                    ORDER BY n.id FOR UPDATE', array($ids));
                if (count($rows ?: array()) !== count($ids)) {
                    $this->db->RollbackTrans();
                    return array('status' => 403);
                }
                foreach ($rows as $row) {
                    $customers[(int) $row['ownerid']] = true;
                    if (!$this->coordinates($row) || !hash_equals($this->gpsVersion($row, $key), $members[$row['id']])) {
                        $this->db->RollbackTrans();
                        return array('status' => 409, 'reason' => 'changed');
                    }
                }
            }
            $group = (int) $lms->CustomergroupAdd(array('name' => $name, 'description' => $description));
            if (!$group) {
                throw new RuntimeException();
            }
            foreach (array_keys($customers) as $customer) {
                if (!$lms->CustomerassignmentAdd(array('customergroupid' => $group, 'customerid' => $customer))) {
                    throw new RuntimeException();
                }
            }
            if ($this->db->CommitTrans() === false) {
                throw new RuntimeException();
            }
            return array('status' => 200, 'id' => $group, 'count' => count($customers),
                'receipt' => $this->groupReceipt($group, $name, array_keys($customers), $key));
        } catch (Throwable $e) {
            $this->db->RollbackTrans();
            return array('status' => 500);
        }
    }

    private function groupReceipt($id, $name, $ids, $key)
    {
        sort($ids, SORT_NUMERIC);
        return hash_hmac('sha256', "saved-customer-group\0" . $id . "\0" . $name . "\0" . implode(',', $ids), $key);
    }

    // Read through a separate request so uncommitted rows cannot confirm a save.
    public function verifyGroup($input, $key)
    {
        $id = filter_var($input['id'] ?? null, FILTER_VALIDATE_INT);
        $receipt = $input['receipt'] ?? null;
        if (!$id || $id < 1 || !is_string($receipt) || strlen($receipt) !== 64) {
            return array('status' => 422);
        }
        $rows = $this->db->GetAll('SELECT g.name, a.customerid FROM customergroups g
            JOIN customerassignments a ON a.customergroupid = g.id WHERE g.id = ?', array($id));
        if (!$rows || !hash_equals($this->groupReceipt($id, $rows[0]['name'], array_column($rows, 'customerid'), $key), $receipt)) {
            return array('status' => 409, 'reason' => 'unverified');
        }
        return array('status' => 200, 'id' => $id, 'count' => count($rows), 'verified' => true);
    }

    public function addComputers(&$result, $gpsKey = null, $groupKey = null)
    {
        $full = isset($result['points']);
        $rows = $this->db->GetAll('SELECT id, lastonline'
            . ($full ? ', ownerid, name, location, INET_NTOA(ipaddr) AS ip, longitude AS lon, latitude AS lat,
                netdev, linktype, linkspeed' : '')
            . ($full && $groupKey ? ', eligible.customerid, eligible.lastname, eligible.firstname' : '')
            . ' FROM vnodes'
            . ($full && $groupKey ? ' LEFT JOIN (
                SELECT c.id AS customerid, c.lastname, c.name AS firstname FROM customers c
                WHERE c.deleted = 0 AND NOT EXISTS (
                    SELECT 1 FROM vcustomerassignments a
                    JOIN excludedgroups e ON e.customergroupid = a.customergroupid
                    WHERE e.userid = lms_current_user() AND a.customerid = c.id)
                ) eligible ON eligible.customerid = vnodes.ownerid' : '')
            . ' WHERE ownerid > 0');
        $now = time();
        foreach ($rows ?: array() as $row) {
            $key = 'pc' . $row['id'];
            if ($row['lastonline']) {
                $result['status'][$key] = array(
                    'state' => $now - $row['lastonline'] > $this->limit ? 'offline' : 'online',
                    'seen' => date('Y-m-d H:i:s', $row['lastonline']),
                );
            }
            if ($full) {
                $result['points'][$key] = array('kind' => 'pc', 'name' => $row['name'],
                    'id' => (int) $row['id'], 'location' => $row['location'],
                    'ip' => $row['ip'], 'xy' => $this->coordinates($row),
                    'customerId' => (int) ($row['customerid'] ?? 0),
                    'customerName' => empty($row['customerid']) ? '' : trim($row['lastname'] . ' ' . $row['firstname']),
                    'groupVersion' => $groupKey && !empty($row['customerid']) && $this->coordinates($row) ? $this->gpsVersion($row, $groupKey) : null,
                    'gpsVersion' => $gpsKey ? $this->gpsVersion($row, $gpsKey) : null);
                $device = 'd' . $row['netdev'];
                if (!empty($row['netdev']) && isset($result['points'][$device])) {
                    $medium = (int) $row['linktype'];
                    $result['points'][$key]['connection'] = array('device' => $device, 'type' => $medium);
                    if ($result['points'][$key]['xy'] && $result['points'][$device]['xy']
                        && $result['points'][$key]['xy'] !== $result['points'][$device]['xy']) {
                        $result['links'][] = array('id' => $key, 'access' => true,
                            'src' => $key, 'dst' => $device, 'type' => $medium,
                            'speed' => $row['linkspeed'], 'via' => array());
                    }
                }
            }
        }
    }

    public function multipleAssignments()
    {
        // Count distinct devices before combining both sides of the customer relation.
        $rows = $this->db->GetAll('SELECT c.id, c.lastname, c.name AS firstname,
                o.id AS ont, o.name AS serial, o.onudescription, o.host_id1, o.host_id2,
                n.id AS pc, n.name AS computer, n.location, INET_NTOA(n.ipaddr) AS ip,
                n.longitude AS lon, n.latitude AS lat
            FROM customers c
            JOIN (SELECT customersid FROM gpondasanonu2customers
                GROUP BY customersid HAVING COUNT(DISTINCT gpononuid) > 1) multi ON multi.customersid = c.id
            JOIN gpondasanonu2customers a ON a.customersid = c.id
            JOIN gpondasanonus o ON o.id = a.gpononuid
            JOIN vnodes n ON n.ownerid = c.id
            ORDER BY c.lastname, c.name, c.id, o.id, n.id');
        $clients = array();
        foreach ($rows ?: array() as $row) {
            $id = (int) $row['id'];
            $clients[$id]['id'] = $id;
            $clients[$id]['name'] = trim($row['lastname'] . ' ' . $row['firstname']);
            $clients[$id]['onts'][$row['ont']] = array(
                'id' => (int) $row['ont'], 'serial' => $row['serial'], 'description' => $row['onudescription'],
                'hosts' => array((int) $row['host_id1'], (int) $row['host_id2']),
            );
            $clients[$id]['pcs'][$row['pc']] = array(
                'id' => (int) $row['pc'], 'name' => $row['computer'], 'location' => $row['location'],
                'ip' => $row['ip'], 'xy' => $this->coordinates($row),
            );
        }
        $result = array();
        foreach ($clients as $client) {
            if (count($client['onts']) > 1 && count($client['pcs']) > 1) {
                $client['onts'] = array_values($client['onts']);
                $client['pcs'] = array_values($client['pcs']);
                $result[] = $client;
            }
        }
        return $result;
    }

    private function customerPositions()
    {
        $rows = $this->db->GetAll('SELECT c.gpononuid, n.location, n.latitude AS lat, n.longitude AS lon,
                n.netdev, o.netdevid, n.id, n.name, INET_NTOA(n.ipaddr) AS ip, o.host_id1, o.host_id2
            FROM gpondasanonu2customers c
            JOIN gpondasanonus o ON o.id = c.gpononuid
            JOIN vnodes n ON n.ownerid = c.customersid
            WHERE n.ownerid > 0');
        $positions = array();
        foreach ($rows ?: array() as $row) {
            $xy = $this->coordinates($row);
            foreach (array(1, 2) as $slot) {
                if ($row['id'] && $row['id'] == $row['host_id' . $slot]) {
                    $positions[$row['gpononuid']]['hosts'][$slot] = array(
                        'name' => $row['name'], 'ip' => $row['ip'], 'xy' => $xy, 'location' => $row['location'],
                    );
                }
            }
            if (!$xy) {
                continue;
            }
            $direct = !empty($row['netdevid']) && $row['netdev'] == $row['netdevid'];
            $positions[$row['gpononuid']][(int) $direct][json_encode($xy)] =
                array('xy' => $xy, 'location' => $row['location']);
        }
        return $positions;
    }

    public function gpon($cache, $hasComputers = false, $standalone = false)
    {
        $positions = $hasComputers && !$standalone ? $this->customerPositions() : array();
        $nodes = array();
        if ($standalone && $hasComputers) {
            foreach ($this->db->GetAll('SELECT id, location, longitude AS lon, latitude AS lat
                FROM vnodes WHERE ownerid > 0') ?: array() as $node) {
                $nodes[$node['id']] = array('xy' => $this->coordinates($node), 'location' => $node['location']);
            }
        }
        $olts = $standalone ? $this->db->GetAll('SELECT d.id, d.id AS device, d.name, d.model, a.location,
            d.longitude AS lon, d.latitude AS lat, n.latitude AS nlat, n.longitude AS nlon
            FROM netdevices d LEFT JOIN netnodes n ON n.id = d.netnodeid
            LEFT JOIN vaddresses a ON a.id = d.address_id WHERE d.id IN ?', array(array_keys($cache['counts']) ?: array(0)))
            : $this->db->GetAll('SELECT g.id, d.id AS device, d.name, d.model, a.location,
            d.longitude AS lon, d.latitude AS lat, n.latitude AS nlat, n.longitude AS nlon
            FROM gpondasanolts g JOIN netdevices d ON d.id = g.netdeviceid
            LEFT JOIN netnodes n ON n.id = d.netnodeid LEFT JOIN vaddresses a ON a.id = d.address_id');
        $onus = $standalone ? array() : $this->db->GetAll('SELECT o.id, o.name, o.onudescription, o.onuid, l.numport,
            l.netdevicesid AS device, a.location, d.longitude AS lon, d.latitude AS lat,
            n.latitude AS nlat, n.longitude AS nlon
            FROM gpondasanonus o JOIN gpondasanonu2olts l ON l.gpononuid = o.id
            LEFT JOIN netdevices d ON d.id = o.netdevid
            LEFT JOIN netnodes n ON n.id = d.netnodeid LEFT JOIN vaddresses a ON a.id = d.address_id');
        $inventory = array();
        foreach ($onus ?: array() as $row) {
            $inventory[$row['device']][$row['numport'] . '.' . $row['onuid']] = $row;
        }
        $points = array();
        foreach ($olts ?: array() as $olt) {
            $id = (int) $olt['device'];
            $key = 'olt' . $id;
            $points[$key] = array(
                'kind' => 'olt', 'id' => $id, 'name' => $olt['name'], 'olt' => $key,
                'location' => $olt['location'], 'xy' => $this->gponPosition($olt),
                'failed' => in_array($olt['id'], $cache['failed'] ?? array()),
                'total' => 0, 'active' => 0, 'inactive' => 0, 'poor' => 0,
            );
            $entries = $cache['olts'][$olt['id']] ?? array();
            $rows = $inventory[$id] ?? array();
            foreach (array_keys($rows + $entries) as $index) {
                if (!preg_match('/^(\d+)\.(\d+)$/D', $index, $parts)) {
                    continue;
                }
                $row = $rows[$index] ?? array();
                $byLink = $positions[$row['id'] ?? 0] ?? array();
                $hosts = $byLink['hosts'] ?? array();
                $candidates = $hosts ? array() : ($byLink[1] ?? $byLink[0] ?? array());
                $source = 'GPS komputera klienta';
                foreach (array(1, 2) as $slot) {
                    if (!empty($hosts[$slot]['xy'])) {
                        $candidates[json_encode($hosts[$slot]['xy'])] = $hosts[$slot];
                        $source = 'GPS · Host ' . $slot;
                        if ($slot === 1 && ($hosts[2]['xy'] ?? null) === $hosts[1]['xy']) {
                            break;
                        }
                    }
                }
                $position = count($candidates) === 1 ? reset($candidates) : null;
                $ambiguous = count($candidates) > 1;
                $entry = $entries[$index] ?? array();
                if ($standalone && isset($nodes[$entry['node_id'] ?? 0])) {
                    $position = $nodes[$entry['node_id']];
                }
                $activity = array('active(2)' => 'active', 'running(3)' => 'active',
                    'inactive(1)' => 'inactive', 'disable(7)' => 'inactive')[$entry['status'] ?? ''] ?? 'unknown';
                $signal = $entry['signal'] ?? '';
                $level = $this->signalClass($signal);
                $stamp = $entry['time'] ?? ($entry ? ($cache['time'] ?? null) : null);
                $port = class_exists('GPON_DASAN') ? GPON_DASAN::OLT8240_format($parts[1], $olt['model']) : $parts[1];
                $points[$key . ':' . $index] = array(
                    'kind' => 'ont', 'id' => (int) ($row['id'] ?? 0), 'olt' => $key,
                    'site' => $olt['name'], 'port' => (string) $port, 'onu' => $parts[2],
                    'name' => ($entry['description'] ?? '') ?: (($row['onudescription'] ?? '') ?: 'ONT ' . $parts[2]),
                    'serial' => ($entry['serial'] ?? '') ?: ($row['name'] ?? ''),
                    'location' => $position['location'] ?? ($row['location'] ?? ''),
                    'xy' => $position['xy'] ?? ($row && !$ambiguous ? $this->gponPosition($row) : null),
                    'hosts' => $hosts,
                    'gpsSource' => $ambiguous ? ($hosts ? 'Host 1 i Host 2 mają różne GPS' : 'Kilka lokalizacji komputerów klienta')
                        : ($position ? $source : ($row && $this->gponPosition($row) ? 'GPS urządzenia lub węzła' : '')),
                    'activity' => $activity, 'level' => $level, 'signal' => $signal,
                    'oltSignal' => $entry['olt_signal'] ?? '',
                    'reason' => $activity === 'inactive' ? ($entry['deactivation_reason'] ?? '') : '',
                    'read' => $stamp ? date('Y-m-d H:i:s', $stamp) : '',
                    'readAt' => (int) $stamp,
                );
                $points[$key]['total']++;
                if ($activity !== 'unknown') {
                    $points[$key][$activity]++;
                }
                if ($level === 'poor') {
                    $points[$key]['poor']++;
                }
            }
        }
        return array('points' => $points, 'links' => array(), 'status' => array(),
            'serverTime' => time(), 'batchAt' => (int) ($cache['time'] ?? 0),
            'time' => !empty($cache['time']) ? date('Y-m-d H:i:s', $cache['time']) : 'brak odczytu zbiorczego');
    }

    private function gponPosition($row)
    {
        return $this->coordinates(array('lon' => $row['nlon'], 'lat' => $row['nlat'])) ?? $this->coordinates($row);
    }

    private function editVersion($key, $kind, $id, $geometry)
    {
        return hash_hmac('sha256', json_encode(array($kind, (int) $id, $geometry)), $key);
    }

    public function saveInfrastructure($kind, $id, $input, $key, $syslog)
    {
        $route = $kind === 'link';
        $value = json_decode($input['geometry'] ?? '');
        $vertices = $route ? $value : array($value);
        if (!is_array($vertices) || count($vertices) > 1000 || array_values($vertices) !== $vertices) {
            return 422;
        }
        $clean = array();
        foreach ($vertices as $v) {
            if (!is_array($v) || count($v) !== 2 || !isset($v[0], $v[1])
                || !is_numeric($v[0]) || !is_numeric($v[1]) || abs($v[0]) > 180 || abs($v[1]) > 85.051129) {
                return 422;
            }
            $clean[] = array(round($v[0], 6), round($v[1], 6));
        }
        if ($this->db->BeginTrans() === false) {
            return 500;
        }
        try {
            if ($route) {
                $row = $this->db->GetRow('SELECT src, dst FROM netlinks WHERE id = ? FOR UPDATE', array($id));
                $via = array();
                $rows = $this->db->GetAll('SELECT longitude AS lon, latitude AS lat
                    FROM netlinkpoints WHERE netlinkid = ? ORDER BY id FOR UPDATE', array($id));
                foreach ($rows ?: array() as $vertex) {
                    $via[] = $this->coordinates($vertex);
                }
                $old = $row ? array('d' . $row['src'], 'd' . $row['dst'], $via) : null;
                $new = $clean;
            } else {
                $table = $kind === 'node' ? 'netnodes' : 'netdevices';
                $row = $this->db->GetRow('SELECT longitude AS lon, latitude AS lat'
                    . ($kind === 'device' ? ', netnodeid' : '') . ' FROM ' . $table . ' WHERE id = ? FOR UPDATE', array($id));
                $old = $row ? array($this->coordinates($row), (int) ($row['netnodeid'] ?? 0)) : null;
                $new = $clean[0];
                if (!empty($row['netnodeid'])) {
                    $parent = $this->db->GetRow('SELECT longitude AS lon, latitude AS lat FROM netnodes WHERE id = ? FOR UPDATE',
                        array($row['netnodeid']));
                    if ($parent && $this->coordinates($parent)) {
                        $this->db->RollbackTrans();
                        return 409;
                    }
                }
            }
            if (!$row || !hash_equals($this->editVersion($key, $kind, $id, $old), $input['version'])) {
                $this->db->RollbackTrans();
                return 409;
            }
            $before = $route ? $old[2] : $old[0];
            if ($before != $new) {
                if ($route) {
                    $deleted = $this->db->Execute('DELETE FROM netlinkpoints WHERE netlinkid = ?', array($id));
                    if ($deleted === false || $deleted != count($before)) {
                        throw new RuntimeException();
                    }
                    foreach ($clean as $xy) {
                        if ($this->db->Execute('INSERT INTO netlinkpoints (netlinkid, longitude, latitude)
                                VALUES (?, ?, ?)', array($id, $xy[0], $xy[1])) != 1) {
                            throw new RuntimeException();
                        }
                    }
                } elseif ($this->db->Execute('UPDATE ' . $table . ' SET longitude = ?, latitude = ? WHERE id = ?',
                    array($new[0], $new[1], $id)) != 1) {
                    throw new RuntimeException();
                }
                if ($syslog) {
                    $resource = $route ? SYSLOG::RES_NETLINK : ($kind === 'node' ? SYSLOG::RES_NETNODE : SYSLOG::RES_NETDEV);
                    $syslog->AddMessage($resource, SYSLOG::OPER_UPDATE, array($resource => $id,
                        'gps_before' => json_encode($before), 'gps_after' => json_encode($new)));
                }
            }
            if ($this->db->CommitTrans() === false) {
                throw new RuntimeException();
            }
            return 200;
        } catch (Throwable $e) {
            $this->db->RollbackTrans();
            return 500;
        }
    }

    public function network($keys = array())
    {
        $data = $this->status();
        $sites = $this->db->GetAll('SELECT n.id, n.name, a.location, n.longitude AS lon, n.latitude AS lat
            FROM netnodes n LEFT JOIN vaddresses a ON a.id = n.address_id');
        $points = array();
        foreach ($sites ?: array() as $site) {
            $points['n' . $site['id']] = array(
                'kind' => 'node', 'id' => (int) $site['id'], 'name' => $site['name'],
                'gpsVersion' => empty($keys['node']) ? null : $this->editVersion($keys['node'], 'node',
                    $site['id'], array($this->coordinates($site), 0)),
                'deviceCount' => 0,
                'location' => $site['location'], 'xy' => $this->coordinates($site),
            );
        }
        $devices = $this->db->GetAll('SELECT d.id, d.name, d.netnodeid, a.location,
            d.longitude AS lon, d.latitude AS lat, ips.ip
            FROM netdevices d LEFT JOIN vaddresses a ON a.id = d.address_id
            LEFT JOIN (SELECT netdev, ' . $this->db->GroupConcat('INET_NTOA(ipaddr)', ', ', true) . ' AS ip
                FROM vnodes WHERE ownerid IS NULL AND netdev > 0 GROUP BY netdev) ips ON ips.netdev = d.id');
        foreach ($devices ?: array() as $device) {
            $site = $points['n' . $device['netnodeid']] ?? array();
            if ($site) {
                $points['n' . $device['netnodeid']]['deviceCount']++;
            }
            $points['d' . $device['id']] = array(
                'kind' => 'device', 'id' => (int) $device['id'], 'name' => $device['name'],
                'inherited' => isset($site['xy']) ? 'n' . $device['netnodeid'] : null,
                'gpsVersion' => isset($site['xy']) || empty($keys['device']) ? null :
                    $this->editVersion($keys['device'], 'device', $device['id'],
                        array($this->coordinates($device), (int) $device['netnodeid'])),
                'location' => $device['location'] ?: ($site['location'] ?? ''),
                'ip' => $device['ip'], 'site' => $site['name'] ?? '',
                'xy' => $site['xy'] ?? $this->coordinates($device),
            );
        }

        $paths = array();
        $vertices = $this->db->GetAll('SELECT netlinkid, longitude AS lon, latitude AS lat
            FROM netlinkpoints ORDER BY id');
        foreach ($vertices ?: array() as $vertex) {
            $xy = $this->coordinates($vertex);
            if ($xy) {
                $paths[$vertex['netlinkid']][] = $xy;
            }
        }
        $links = array();
        $rows = $this->db->GetAll('SELECT id, src, dst, type, speed FROM netlinks');
        foreach ($rows ?: array() as $row) {
            $src = 'd' . $row['src'];
            $dst = 'd' . $row['dst'];
            if (empty($points[$src]['xy']) || empty($points[$dst]['xy'])) {
                continue;
            }
            $links[] = array(
                'id' => (int) $row['id'],
                'gpsVersion' => empty($keys['link']) ? null : $this->editVersion($keys['link'], 'link',
                    $row['id'], array($src, $dst, $paths[$row['id']] ?? array())),
                'src' => $src, 'dst' => $dst, 'type' => (int) $row['type'],
                'speed' => $row['speed'], 'via' => $paths[$row['id']] ?? array(),
            );
        }
        return $data + array('points' => $points, 'links' => $links);
    }
}
