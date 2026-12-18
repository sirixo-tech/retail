<?php

namespace App\Console\Commands;

use App\Support\OpenApiGenerator;
use Illuminate\Console\Command;

class ExportOpenApiCommand extends Command
{
    protected $signature = 'openapi:export {--path= : Output path for the OpenAPI 3.1 JSON spec (defaults to ../docs/api/openapi.json)}';

    protected $description = 'Export the complete OpenAPI 3.1.0 specification from live registered /api/v1/* routes.';

    public function handle(OpenApiGenerator $generator): int
    {
        $spec = $generator->generate();
        $outPath = (string) ($this->option('path') ?: dirname(base_path()).'/docs/api/openapi.json');

        $dir = dirname($outPath);
        if (! is_dir($dir)) {
            mkdir($dir, 0755, true);
        }

        // Remove volatile timestamp when exporting committed spec so diffs stay deterministic
        $exportSpec = $spec;
        unset($exportSpec['x-generated-at']);

        $json = json_encode($exportSpec, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)."\n";
        file_put_contents($outPath, $json);

        $this->info(sprintf(
            'Exported OpenAPI 3.1.0 spec to %s (%d paths, %d operations).',
            $outPath,
            (int) ($spec['x-total-paths'] ?? 0),
            (int) ($spec['x-total-operations'] ?? 0),
        ));

        return self::SUCCESS;
    }
}
