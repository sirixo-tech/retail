<?php

declare(strict_types=1);

namespace App\Support;

final class ProductMedia
{
    /**
     * Extract the first valid image URL from `details.images` or `details.gallery`.
     *
     * @param  array<string, mixed>  $rawDetails
     */
    public static function firstDetailImage(array $rawDetails): ?string
    {
        foreach (['images', 'gallery'] as $key) {
            if (isset($rawDetails[$key]) && is_array($rawDetails[$key])) {
                foreach ($rawDetails[$key] as $candidate) {
                    if (is_string($candidate) && trim($candidate) !== '') {
                        return trim($candidate);
                    }
                }
            }
        }

        return null;
    }

    /**
     * Merge and deduplicate product images across primary fields (`image`, `image_url`,
     * `details.image`, optional master image) and both `details.gallery` & `details.images`.
     *
     * @param  array<string, mixed>  $rawDetails
     * @return list<string>
     */
    public static function mergeGallery(
        ?string $image,
        ?string $imageUrl,
        array $rawDetails,
        ?string $masterImageUrl = null,
    ): array {
        $seen = [];
        $gallery = [];

        $append = static function (mixed $value) use (&$seen, &$gallery): void {
            if (! is_string($value)) {
                return;
            }
            $trimmed = trim($value);
            if ($trimmed === '' || isset($seen[$trimmed])) {
                return;
            }
            $seen[$trimmed] = true;
            $gallery[] = $trimmed;
        };

        $append($image);
        $append($imageUrl);
        $append($rawDetails['image'] ?? null);

        if (isset($rawDetails['gallery']) && is_array($rawDetails['gallery'])) {
            foreach ($rawDetails['gallery'] as $g) {
                $append($g);
            }
        }

        if (isset($rawDetails['images']) && is_array($rawDetails['images'])) {
            foreach ($rawDetails['images'] as $img) {
                $append($img);
            }
        }

        if ($gallery === []) {
            $append($masterImageUrl);
        }

        return $gallery;
    }
}
