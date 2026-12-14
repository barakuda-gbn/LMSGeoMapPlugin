<?php

class LMSGeoMapPlugin extends LMSPlugin
{
    const PLUGIN_DIRECTORY_NAME = 'LMSGeoMapPlugin';
    const PLUGIN_NAME = 'Geo Mapa';
    const PLUGIN_DESCRIPTION = 'Interaktywna mapa urządzeń, węzłów i połączeń LMS';
    const PLUGIN_SOFTWARE_VERSION = '1.0.0';

    public function registerHandlers()
    {
        require_once __DIR__ . '/handlers/GeoMapHandler.php';
        $this->handlers = array();
        foreach (array(
            'smarty_initialized' => 'templates',
            'modules_dir_initialized' => 'modules',
            'menu_initialized' => 'menu',
            'access_table_initialized' => 'permissions',
        ) as $hook => $method) {
            $this->handlers[$hook] = array('class' => 'GeoMapHandler', 'method' => $method);
        }
    }
}
