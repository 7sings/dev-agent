export class ActiveToolSet {

    private readonly activeNames: Set<string>;

    constructor(initialNames: readonly string[] = []) {
        // 初始化激活工具
        this.activeNames = new Set(initialNames);
    }

    activate(names: readonly string[]): void {
        // 将工具名称加入 Set
        for (const name of names) {
            this.activeNames.add(name);
        }
    }

    has(name: string): boolean {
        // 判断工具是否已激活
        return this.activeNames.has(name);
    }

    list(): string[] {
        // 返回所有激活工具名称
        return [...this.activeNames.values()];
    }
}