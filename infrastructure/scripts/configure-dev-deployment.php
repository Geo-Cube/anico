<?php
// Pinned Coolify model API; never print tokens, environment values or SQL errors.
try {
    require '/var/www/html/vendor/autoload.php';
    $app = require '/var/www/html/bootstrap/app.php';
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
    $name = $input['environment'];
    if (!in_array($name, ['dev', 'prod'], true) || $input['serviceName'] !== 'anico-'.$name.'-applications' || !preg_match('/^[a-f0-9]{64}$/', $input['token'])) throw new RuntimeException('Invalid input');
    $changed = false;
    $result = Illuminate\Support\Facades\DB::transaction(function () use ($input, $name, &$changed) {
        $project = App\Models\Project::where('team_id', 0)->where('name', 'AniCo')->sole();
        if ($project->description !== 'Managed by AniCo Ansible: application environments') throw new RuntimeException('Unmanaged project');
        $environment = $project->environments()->where('name', $name)->sole();
        $server = App\Models\Server::findOrFail(0);
        $destination = $server->destinations()->firstOrFail();
        $matches = $environment->services()->where('name', $input['serviceName'])->get();
        if ($matches->count() > 1) throw new RuntimeException('Duplicate service');
        $service = $matches->first();
        $isNew = !$service;
        if ($service && ($service->description !== $input['description'] || $service->server_id !== $server->id || $service->connect_to_docker_network)) throw new RuntimeException('Unmanaged service');
        $compose = $input['compose'];
        // IaC re-application must preserve a newer CI release instead of rolling it back.
        if ($service) {
            $previous = parseDockerComposeYaml($service->docker_compose_raw);
            if (isset($previous['services']['auth']) && !isset($compose['services']['auth'])) throw new RuntimeException('Auth downgrade refused');
            // Doménové služby z CI releasu nesmí zmizet starším bootstrapem; zaregistruj čtyřsložkový release.
            foreach (['animal', 'breeder'] as $part) if (isset($previous['services'][$part]) && !isset($compose['services'][$part])) throw new RuntimeException('Domain service downgrade refused');
            $repositories = ['frontend' => 'frontend', 'auth' => 'auth-service', 'animal' => 'animal-service', 'breeder' => 'breeder-service'];
            foreach ($repositories as $part => $repository) {
                if (!isset($compose['services'][$part]) || !isset($previous['services'][$part])) continue;
                $image = $previous['services'][$part]['image'] ?? '';
                if (!preg_match('#^ghcr\.io/geo-cube/anico-'.$repository.'@sha256:[a-f0-9]{64}$#', $image)) throw new RuntimeException('Unmanaged image');
                $compose['services'][$part]['image'] = $image;
                $compose['services'][$part]['labels']['com.anico.revision'] = $previous['services'][$part]['labels']['com.anico.revision'];
            }
            $revision = $compose['services']['frontend']['labels']['com.anico.revision'];
            $compose['services']['frontend']['volumes'][0]['source'] = './anico-release-'.$revision.'.json';
            $compose['services']['frontend']['volumes'][0]['target'] = '/usr/share/nginx/html/anico-release-'.$revision.'.json';
            $releaseImages = [];
            foreach ($repositories as $part => $repository) if (isset($compose['services'][$part])) $releaseImages[$repository] = $compose['services'][$part]['image'];
            $compose['services']['frontend']['volumes'][0]['content'] = json_encode([
                'revision' => $revision,
                'images' => $releaseImages,
            ], JSON_THROW_ON_ERROR);
        }
        $service ??= new App\Models\Service;
        $comparison = $compose;
        unset($comparison['services']['frontend']['volumes'][0]['content']);
        // Coolify stores inline file content separately and removes it from raw YAML.
        $rawChanged = $isNew || $previous != $comparison;
        $service->fill(['name' => $input['serviceName'], 'description' => $input['description'],
            'environment_id' => $environment->id, 'server_id' => $server->id,
            'destination_id' => $destination->id, 'destination_type' => $destination->getMorphClass(),
            'connect_to_docker_network' => false, 'is_container_label_escape_enabled' => false]);
        if ($rawChanged) $service->docker_compose_raw = json_encode($compose, JSON_THROW_ON_ERROR);
        if ($service->isDirty()) { $service->save(); $changed = true; }
        $service->parse(isNew: $isNew);
        // Coolify ponechá záznam služby odebrané z compose (dřívější `backend`). Smaže se až po
        // zastavení jejího kontejneru (`exited`); běžící záznam nechá na další spuštění.
        foreach ($service->applications()->whereNotIn('name', array_keys($compose['services']))->get() as $stale) {
            if (!str_starts_with((string) $stale->status, 'exited')) continue;
            $stale->delete();
            $changed = true;
        }
        $oldDatabaseVariable = $service->environment_variables()->where('key', 'MONGODB_URI')->first();
        if ($oldDatabaseVariable) {
            if ($oldDatabaseVariable->value !== '{{environment.MONGODB_URI}}') throw new RuntimeException('Unexpected database variable');
            $oldDatabaseVariable->delete();
            $changed = true;
        }
        // DSN teď dostávají jen backendy jako soubor; proměnná služby by šla i do frontendu.
        $oldSentryVariable = $service->environment_variables()->where('key', 'SENTRY_DSN')->first();
        if ($oldSentryVariable) {
            if ($oldSentryVariable->value !== '{{environment.SENTRY_DSN}}') throw new RuntimeException('Unexpected monitoring variable');
            $oldSentryVariable->delete();
            $changed = true;
        }
        // Prod má LOG_LEVEL napevno v compose; proměnné služby dostává i frontend.
        foreach ($name === 'dev' ? ['LOG_LEVEL'] : [] as $key) {
            if (!$environment->environment_variables()->where('key', $key)->exists()) throw new RuntimeException('Missing shared variable');
            $variable = $service->environment_variables()->where('key', $key)->first() ?? new App\Models\EnvironmentVariable;
            $variable->fill(['key' => $key, 'value' => '{{environment.'.$key.'}}',
                'resourceable_type' => $service->getMorphClass(), 'resourceable_id' => $service->id,
                'is_literal' => false, 'is_runtime' => true, 'is_buildtime' => false,
                'is_shown_once' => false]);
            if ($variable->isDirty()) { $variable->save(); $changed = true; }
        }
        $instance = App\Models\InstanceSettings::findOrFail(0);
        $instance->is_api_enabled = true;
        if ($instance->isDirty()) { $instance->save(); $changed = true; }
        $owner = App\Models\User::findOrFail(0);
        $tokenName = $name === 'dev' ? 'AniCo development CI' : 'AniCo production CI';
        $token = $owner->tokens()->where('name', $tokenName)->first() ?? new App\Models\PersonalAccessToken;
        $rotated = $token->exists && $token->token !== hash('sha256', $input['token']);
        $token->fill(['name' => $tokenName, 'token' => hash('sha256', $input['token']),
            'team_id' => 0, 'abilities' => ['read', 'write', 'deploy']]);
        $token->tokenable()->associate($owner);
        if (!$token->exists || $rotated) $token->expires_at = now()->addYear();
        if ($token->expires_at && $token->expires_at->isPast()) throw new RuntimeException('Deploy token expired; rotate explicitly');
        if ($token->isDirty()) { $token->save(); $changed = true; }
        $revisions = array_unique(array_map(fn($part) => $part['labels']['com.anico.revision'], $compose['services']));
        return ['uuid' => $service->uuid, 'changed' => $changed, 'readyToStart' => count($revisions) === 1];
    });
    if (in_array('--start', $argv, true)) {
        if (!$result['readyToStart']) throw new RuntimeException('Mixed bootstrap release; deploy verified CI images first');
        App\Actions\Service\StartService::run(App\Models\Service::where('uuid', $result['uuid'])->sole());
    }
    echo json_encode($result, JSON_THROW_ON_ERROR), "\n";
} catch (Throwable $error) {
    fwrite(STDERR, 'Deployment configuration failed; values suppressed. '.get_class($error).' at '.basename($error->getFile()).':'.$error->getLine()."\n");
    exit(1);
}
