"""Verify event broker boundaries without printing credentials or message payloads."""
import json
import re
import subprocess
import sys

expected_image, environment = sys.argv[1:3]
assert environment in ('dev', 'prod')
resource = 'anico-' + environment + '-events'
assert re.fullmatch(r'nats:2\.15\.2-alpine@sha256:[a-f0-9]{64}', expected_image)


def inspect(kind, name):
    return json.loads(subprocess.check_output(['docker', kind, 'inspect', name], text=True))[0]


broker = inspect('container', resource)
assert broker['Config']['Image'] == expected_image
assert broker['State']['Health']['Status'] == 'healthy'
assert not broker['HostConfig']['PortBindings']
assert broker['HostConfig']['ReadonlyRootfs']
assert broker['Config']['User'] == '1000:1000'
assert broker['Config']['Labels']['com.anico.managed-by'] == 'ansible'
assert broker['Config']['Labels']['com.anico.environment'] == environment
assert broker['HostConfig']['Memory'] > 0 and broker['HostConfig']['NanoCpus'] > 0
assert broker['HostConfig']['LogConfig']['Type'] == 'local'
assert set(broker['NetworkSettings']['Networks']) == {resource}
assert inspect('network', resource)['Internal']
assert any(mount['Destination'] == '/etc/nats/server.json' and not mount['RW'] for mount in broker['Mounts'])
assert not any(value.startswith(('NATS_PASSWORD=', 'NATS_URL=', 'NATS_USER=')) for value in broker['Config']['Env'])
for name, user in [('breeder', 'breeder-publisher'), ('animal', 'animal-consumer')]:
    path = '/srv/anico/' + environment + '/applications/secrets/' + name + '-verification-broker.json'
    with open(path, encoding='utf8') as handle:
        credentials = json.load(handle)
    assert credentials['server'] == 'nats://' + resource + ':4222'
    assert credentials['user'] == user
    assert re.fullmatch(r'[a-f0-9]{64}', credentials['password'])
assert any(mount.get('Name') == resource + '-data' and mount['Destination'] == '/data' for mount in broker['Mounts'])
print('Verified healthy non-root broker, private network, persistent data and no published ports.')
