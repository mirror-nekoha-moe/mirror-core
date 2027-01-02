import chalk from 'chalk';
import { TaskStatusRepository } from '@Domain/TaskStatus/Repository/TaskStatusRepository';

export abstract class BaseTask {
    static async runTask(interval: number, errorDelay: number, taskName: string, task: () => Promise<void>, initialDelay?: number): Promise<void> {
        let timer: NodeJS.Timeout | null = null;
        let inErrorBackoff = false;
        let running = false;

        const schedule = (delay: number) => {
            if (timer) return;

            timer = setTimeout(async () => {
                timer = null;
                await execute();
            }, delay);
        };

        const execute = async (): Promise<void> => {
            if (running) return;

            running = true;
            await TaskStatusRepository.markStarted(taskName).catch(() => {});

            try {
                await task();

                if (inErrorBackoff) {
                    console.log(
                        chalk.green(`Task::${taskName} recovered, resuming normal schedule`)
                    );
                    inErrorBackoff = false;
                }

                await TaskStatusRepository.markFinished(taskName, null, new Date(Date.now() + interval)).catch(() => {});
                schedule(interval);
            } catch (err) {
                console.error(
                    chalk.red(`Task::${taskName} encountered an error:`),
                    err instanceof Error ? err.message : err
                );

                if (!inErrorBackoff) {
                    inErrorBackoff = true;
                    console.log(
                        chalk.yellow(
                            `Task::${taskName} retrying in ${errorDelay / 60000} minutes...`
                        )
                    );
                }

                let message = String(err);
                if (err instanceof Error) {
                    message = err.message;
                }
                await TaskStatusRepository.markFinished(taskName, message, new Date(Date.now() + errorDelay)).catch(() => {});
                schedule(errorDelay);
            } finally {
                running = false;
            }
        };

        console.log(chalk.cyan(`Starting Task::${taskName}`));
        if (initialDelay && initialDelay > 0) {
            console.log(chalk.yellow(`Task::${taskName} delayed by ${initialDelay / 60000} minutes before first run`));
            await TaskStatusRepository.markScheduled(taskName, new Date(Date.now() + initialDelay)).catch(() => {});
            schedule(initialDelay);
        } else {
            void execute();
        }
    }
}
