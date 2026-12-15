CREATE TABLE IF NOT EXISTS geomap_ont_readings (
    olt_id INTEGER NOT NULL,
    onu_key VARCHAR(48) NOT NULL,
    read_at BIGINT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (olt_id, onu_key)
);

INSERT INTO dbinfo (keytype, keyvalue)
VALUES ('dbversion_LMSGeoMapPlugin', '2026121500')
ON CONFLICT (keytype) DO UPDATE SET keyvalue = EXCLUDED.keyvalue;
