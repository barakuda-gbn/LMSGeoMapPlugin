<?php

class GeoMapHandler
{
    public function templates(Smarty $smarty)
    {
        LMSGeoMapPlugin::insertDefaultTemplateDir($smarty);
        if (($_GET['m'] ?? '') === 'netdevadd' && ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET'
            && !isset($_GET['id']) && isset($_GET['geomap_lon'], $_GET['geomap_lat'])) {
            $smarty->registerFilter('output', array($this, 'prefillDevice'));
        }
        return $smarty;
    }

    public function prefillDevice($html)
    {
        $lon = filter_var($_GET['geomap_lon'], FILTER_VALIDATE_FLOAT);
        $lat = filter_var($_GET['geomap_lat'], FILTER_VALIDATE_FLOAT);
        if ($lon === false || $lat === false || abs($lon) > 180 || abs($lat) > 85.051129) {
            return $html;
        }
        foreach (array('longitude' => $lon, 'latitude' => $lat) as $field => $value) {
            $html = preg_replace('/(<input\b[^>]*\bname="netdev\[' . $field . '\]"[^>]*\bvalue=")"/i',
                '${1}' . number_format($value, 6, '.', '') . '"', $html, 1);
        }
        return $html;
    }

    public function modules(array $dirs)
    {
        array_unshift($dirs, dirname(__DIR__) . '/modules');
        return $dirs;
    }

    public function menu(array $menu)
    {
        if (isset($menu['netdevices'])) {
            $menu['netdevices']['submenu']['geomap'] = array(
                'name' => 'Geo Mapa', 'link' => '?m=geomap',
                'tip' => 'Urządzenia, węzły i połączenia na mapie', 'prio' => 75,
            );
            uasort($menu['netdevices']['submenu'], 'menu_cmp');
        }
        return $menu;
    }

    public function permissions($data = null)
    {
        AccessRights::getInstance()->insertPermission(new Permission(
            'geomap_gpon', 'Geo Mapa – odczyty GPON', '^geomapgpon$', null, array()
        ), AccessRights::FIRST_FORBIDDEN_PERMISSION);
        AccessRights::getInstance()->insertPermission(new Permission(
            'geomap_view', 'Geo Mapa – podgląd infrastruktury i adresów IP',
            '^geomap$', null, array('netdevices' => array('geomap'))
        ), AccessRights::FIRST_FORBIDDEN_PERMISSION);
        return $data;
    }
}
