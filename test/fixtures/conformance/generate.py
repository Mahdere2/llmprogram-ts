"""Refresh the four prompts and YAML files from the Python reference, offline.

The examples come from https://github.com/goodput-dev/llmprogram at
a47b81b7aa96ee5ba1906ecbc753c1dc27a31399 (MIT, copyright 2025 Dipankar Sarkar).
Install that checkout's Python dependencies, then run
`python generate.py /path/to/llmprogram`. Edit the *.inputs.json files to
change the cases. No OpenAI account or Redis server is needed.
"""
import argparse
import asyncio
import json
import shutil
import sys
from pathlib import Path


async def generate(repo: Path) -> None:
    # Import the renderer from the same checkout as the example programs.
    sys.path.insert(0, str(repo))
    from llmprogram.LLMProgram import LLMProgram, LLMValidationError

    fixtures = Path(__file__).resolve().parent
    for name in ("question_answerer", "data_extractor", "validate_query", "text_summarizer"):
        yaml = fixtures / f"{name}.yaml"
        shutil.copyfile(repo / "examples" / yaml.name, yaml)
        inputs = json.loads((fixtures / f"{name}.inputs.json").read_text(encoding="utf-8"))
        async with LLMProgram(str(yaml), enable_cache=False, api_key="offline") as program:
            program._validate_input(inputs["valid"])
            try:
                program._validate_input(inputs["invalid"])
            except LLMValidationError:
                pass
            else:
                raise ValueError(f"{name} unexpectedly accepted the invalid input")
            prompt = program._render_template(**inputs["valid"])
            (fixtures / f"{name}.prompt.txt").write_bytes(prompt.encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path, help="Python llmprogram checkout")
    source = parser.parse_args().repo.resolve()
    if not (source / "llmprogram" / "LLMProgram.py").is_file():
        parser.error("expected a Python llmprogram checkout")
    asyncio.run(generate(source))
