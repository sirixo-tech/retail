<?php

return [
    'gemini_api_key' => (string) env('GEMINI_API_KEY', ''),
    'openai_api_key' => (string) env('OPENAI_API_KEY', ''),
    'anthropic_api_key' => (string) env('ANTHROPIC_API_KEY', ''),
    'groq_api_key' => (string) env('GROQ_API_KEY', ''),
];
