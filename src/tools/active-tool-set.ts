export class ActiveToolSet {

    private readonly activeNames: Set<string>;

    constructor(initialNames: readonly string[] = []) {
        // TODO：初始化激活工具
        this.activeNames = new Set(initialNames);
    }

    activate(names: readonly string[]): void {
        // TODO：将工具名称加入 Set
        for (const name of names) {
            this.activeNames.add(name);
        }
    }

    has(name: string): boolean {
        // TODO：判断工具是否已激活
        return this.activeNames.has(name);
    }

    list(): string[] {
        // TODO：返回所有激活工具名称
        return [...this.activeNames.values()];
    }
}