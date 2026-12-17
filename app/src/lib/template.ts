/** Text of a new spec, a valid starting point that shows the main ideas. */
export function newSpecTemplate(name: string): string {
  return `settings {
    name: "${name}"
    output: md
    output_dir: "prompts"
    output_language: de
}

task first_task {
    desc: "What this task delivers"

    component App {
        desc: "The application"
        done: "It starts without errors"
    }
}
`;
}

/** File names that work on every operating system. */
export function isValidSpecName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name);
}
