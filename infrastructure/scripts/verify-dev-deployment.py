"""Verify running images of one environment and boundaries without printing credentials."""
import json
import re
import subprocess
import sys
import time
from urllib.parse import urlsplit

identity, environment = sys.argv[1:3]
assert environment in ('dev', 'prod')
production = environment == 'prod'
HOST = 'anico.online' if production else 'dev.anico.online'
PROJECT = 'anico-' + environment
assert re.fullmatch(r'[A-Za-z0-9-]{8,100}', identity)


def inspect(name):
    result = subprocess.run(['docker', 'inspect', name], capture_output=True, text=True)
    return json.loads(result.stdout)[0] if result.returncode == 0 else None


REPOSITORIES = {'frontend': 'frontend', 'auth': 'auth-service', 'animal': 'animal-service',
                'breeder': 'breeder-service'}


def request(path):
    return subprocess.check_output(['docker', 'exec', 'coolify-proxy', 'wget', '-qO-',
                                    '--header=Host: ' + HOST, 'http://127.0.0.1' + path], text=True)


def wait_routed(path):
    # Traefik zaregistruje kontejner až chvíli poté, co je zdravý; do té doby vrací 404.
    for attempt in range(15):
        try:
            return request(path)
        except subprocess.CalledProcessError:
            time.sleep(2)
    return request(path)


def wait_healthy(names):
    for attempt in range(40):
        found = {name: inspect(name + '-' + identity) for name in names}
        if all(value and value['State'].get('Health', {}).get('Status') == 'healthy' for value in found.values()):
            return found
        time.sleep(3)
    raise RuntimeError('Containers did not become healthy; inspect Coolify')


# Release musí obsahovat všechny čtyři komponenty; kontejnery se ověřují proti jeho manifestu.
frontend = wait_healthy(['frontend'])['frontend']
release = json.loads(wait_routed('/anico-release-' + frontend['Config']['Labels']['com.anico.revision'] + '.json'))
assert set(release['images']) == set(REPOSITORIES.values()), 'Release manifest does not match required components'
containers = wait_healthy(list(REPOSITORIES))

revisions = set()
for name, container in containers.items():
    assert not container['HostConfig']['PortBindings'], 'Unexpected published port'
    assert container['HostConfig']['ReadonlyRootfs']
    assert container['HostConfig']['CapDrop'] == ['ALL']
    assert any(option.startswith('no-new-privileges') for option in container['HostConfig']['SecurityOpt'])
    assert container['Config']['User'] not in ['', '0', 'root']
    assert container['Config']['Labels']['com.anico.environment'] == environment
    revision = container['Config']['Labels']['com.anico.revision']
    assert re.fullmatch('[a-f0-9]{40}', revision)
    revisions.add(revision)
    repository = REPOSITORIES[name]
    assert re.fullmatch('ghcr.io/geo-cube/anico-' + repository + '@sha256:[a-f0-9]{64}', container['Config']['Image'])
    networks = set(container['NetworkSettings']['Networks'])
    assert container['HostConfig']['Memory'] > 0 and container['HostConfig']['NanoCpus'] > 0, 'Missing resource limit'
    assert not any(('/srv/anico/' + ('dev' if production else 'prod') + '/') in mount.get('Source', '') for mount in container['Mounts']), 'Files of another environment mounted'
    if production:
        # Vývojové přihlášení a testovací účty nesmí být v produkci ani vypnuté proměnnou.
        assert not any(value.startswith(('AUTH_DEVELOPMENT_ENABLED=', 'AUTH_TEST_ACCOUNTS_ENABLED=', 'AUTH_JWKS_URL=')) for value in container['Config']['Env'])
        assert name == 'frontend' or 'APP_ENV=prod' in container['Config']['Env']
        jwks_mounted = any(mount['Destination'] == '/run/secrets/identity-jwks' and not mount['RW'] for mount in container['Mounts'])
        assert jwks_mounted == (name in ('animal', 'breeder')), 'Unexpected identity keys mount'
        assert ('anico-prod-gateway' in networks) == (name == 'auth'), 'Gateway network is only for auth-service'
    assert PROJECT + '-app' in networks
    assert not any(value.startswith(('NATS_PASSWORD=', 'NATS_URL=', 'NATS_USER=', 'BREEDER_VERIFICATION_BROKER_PASSWORD=', 'ANIMAL_VERIFICATION_BROKER_PASSWORD=')) for value in container['Config']['Env'])
    # DSN jen jako read-only soubor backendů; v Config.Env ho nesmí mít žádná komponenta.
    assert not any(value.startswith('SENTRY_DSN=') for value in container['Config']['Env'])
    sentry_mounted = any(mount['Destination'] == '/run/secrets/sentry-dsn' and not mount['RW'] for mount in container['Mounts'])
    assert sentry_mounted == (name != 'frontend'), 'Unexpected GlitchTip DSN mount'
    publisher_enabled = 'AUTH_REGISTRATION_PUBLISHER_ENABLED=true' in container['Config']['Env']
    allowed_networks = {PROJECT + '-app', PROJECT + '-data', identity}
    if (name == 'auth' and publisher_enabled) or name in ('animal', 'breeder'):
        allowed_networks.add(PROJECT + '-events')
    if production and name == 'auth':
        allowed_networks.add('anico-prod-gateway')
    assert networks <= allowed_networks
    if name == 'frontend':
        assert PROJECT + '-events' not in networks
        assert PROJECT + '-data' not in networks
        assert not any(value.startswith('MONGODB_URI=') for value in container['Config']['Env'])
    elif name in ('animal', 'breeder'):
        assert PROJECT + '-events' in networks
        broker_secret = '/run/secrets/' + name + '-verification-broker-json'
        assert name.upper() + '_VERIFICATION_BROKER_FILE=' + broker_secret in container['Config']['Env']
        assert any(mount['Destination'] == broker_secret and not mount['RW'] for mount in container['Mounts'])
        broker_credentials = json.loads(subprocess.check_output(['docker', 'exec', name + '-' + identity, 'cat', broker_secret], text=True))
        assert broker_credentials['server'] == 'nats://' + PROJECT + '-events:4222'
        assert broker_credentials['user'] == ('breeder-publisher' if name == 'breeder' else 'animal-consumer')
        assert re.fullmatch(r'[a-f0-9]{64}', broker_credentials['password'])
        assert all(broker_credentials['password'] not in value for value in container['Config']['Env'])
        assert not any(value.startswith('BREEDER_SERVICE_URL=') for value in container['Config']['Env'])
        assert PROJECT + '-data' in networks
        assert not any(value.startswith('MONGODB_URI=') for value in container['Config']['Env'])
        secret = '/run/secrets/' + name + '-mongodb-uri'
        assert any(mount['Destination'] == secret and not mount['RW'] for mount in container['Mounts'])
        uri = urlsplit(subprocess.check_output(['docker', 'exec', name + '-' + identity, 'cat', secret], text=True).strip())
        assert uri.hostname == PROJECT + '-mongodb'
        assert uri.username == 'anico_' + name + '_' + environment + '_app'
        assert uri.path == '/anico_' + name
    else:
        assert PROJECT + '-data' in networks
        assert not any(value.startswith(('MONGODB_URI=', 'GOOGLE_CLIENT_SECRET=')) for value in container['Config']['Env'])
        assert len(container['Mounts']) >= 4
        if publisher_enabled:
            assert PROJECT + '-events' in networks
            assert any(mount['Destination'] == '/run/secrets/auth-registration-broker-json' and not mount['RW'] for mount in container['Mounts'])
        assert not any(value.startswith(('NATS_PASSWORD=', 'NATS_URL=')) for value in container['Config']['Env'])
assert len(revisions) == 1, 'Mixed release revisions'

assert '<html' in request('/').lower()


def rejected(path, status):
    result = subprocess.run(['docker', 'exec', 'coolify-proxy', 'wget', '-qO-', '--header=Host: ' + HOST,
                             'http://127.0.0.1' + path], capture_output=True, text=True)
    return result.returncode != 0 and str(status) in result.stderr


for name in ('animal', 'breeder'):
    assert json.loads(request('/api/' + name + '/ready'))['status'] == 'ok'
# Neznámé /api cesty nesmí skončit v SPA fallbacku (index.html s HTTP 200).
assert rejected('/api/unknown', 404), 'Unknown /api path is not 404'
# Chráněné API bez relace odmítne už auth-service, dosažitelná přes forwardAuth.
for name in ('animal', 'breeder'):
    assert rejected('/api/' + name + '/unknown', 401), 'Protected API does not require a session'
if production:
    for path in ('docs', 'openapi.json', 'development/identity', 'test-accounts', '.well-known/jwks.json', 'internal/verify'):
        assert rejected('/api/auth/' + path, 404), 'Unexpected public auth route'
assert release['revision'] in revisions
for name, container in containers.items():
    assert release['images'][REPOSITORIES[name]] == container['Config']['Image']
print('Verified healthy matching images, frontend and API readiness routing, non-root/read-only containers, private ports and separate DB credentials/networks.')
