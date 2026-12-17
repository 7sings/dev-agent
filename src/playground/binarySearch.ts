function searchRange(
    nums: number[],
    target: number,
): number[] {
    // TODO
    if (nums.length === 0) {
        return [-1, -1];
    }
    const n = nums.length;


    function firstTrue(
        n: number,
        predicate: (index: number) => boolean,
    ): number {
        // TODO
        let left = 0, right = n - 1;

        while (left <= right) {
            const mid = left + Math.floor((right - left) / 2);
            if (predicate(mid)) {
                right = mid - 1;
            } else {
                left = mid + 1;
            }
        }

        return left;
    }
    function lowerBound() {
        const res = firstTrue(n, i => nums[i]! >= target);

        return res === n ? -1 : res;
    }

    function upperBound() {
        const res = firstTrue(n, i => nums[i]! > target);
        return res - 1 >= n ? -1 : res - 1;

    }

    return [lowerBound(), upperBound()]
}


console.log(searchRange([1, 2, 2, 2, 3, 4], 2)); // [1, 3]
console.log(searchRange([1, 2, 2, 2, 3, 4], 3)); // [4, 4]
console.log(searchRange([1, 2, 2, 2, 3, 4], 5)); // [-1, -1]
console.log(searchRange([], 2));                 // [-1, -1]
console.log(searchRange([2, 2, 2], 2));          // [0, 2]