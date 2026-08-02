// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TEST-ONLY. Stands in for a real B20 token (stablecoin or corner
///         token) in local Hardhat tests, since Base's B20 precompile only
///         exists on Base itself — there's nothing to deploy against on a
///         local `hardhat` network or any other chain. Implements exactly
///         the surface RevenuePool and SecondaryMarket actually call
///         (transfer/transferFrom/approve/allowance/balanceOf/mint), no
///         more. Never referenced by contracts/script/Deploy.s.sol or the
///         Hardhat deploy script — this must never end up in a real
///         deployment; it's here purely so `npx hardhat test` has
///         something real to deploy and exercise the pool/market logic
///         against.
contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public decimals;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory _name, string memory _symbol, uint8 _decimals) {
        name = _name;
        symbol = _symbol;
        decimals = _decimals;
    }

    /// @notice Open mint — fine for a test double, would be a critical
    ///         vulnerability in anything real. Never confuse this contract
    ///         for a real token.
    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "MockERC20: insufficient allowance");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - amount;
        }
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(balanceOf[from] >= amount, "MockERC20: insufficient balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}
