import { useEffect, useState } from 'react';
import './App.css';

export interface ParentAccount {
    mmc: string[];
    accountId: string;
    isMParent: boolean;
    isMChild: boolean;
    isMultiplex: boolean;
}

export interface Account {
    id: string;
    accountId: string;
    accountVan: string;
    accountTitle: string;
    displayName: string;
    accountAlias: string;
    accountStatus: number; // Unix time as a number (long integer equivalent)
    currency: string;
    type: string;
    tradingType: string;
    faclient: boolean;
    clearingStatus: string;
    covestor: boolean;
    parent: ParentAccount;
    desc: string;
}


function App() {
    const [accounts, setAccounts] = useState<Account[]>();

    useEffect(() => {
        populateAccountData();
    }, []);

    const contents = accounts === undefined
        ? <p><em>Loading... Please refresh once the ASP.NET backend has started. See <a href="https://aka.ms/jspsintegrationreact">https://aka.ms/jspsintegrationreact</a> for more details.</em></p>
        : <table className="table table-striped" aria-labelledby="tabelLabel">
            <thead>
                <tr>
                    <th>accountId</th>
                    <th>accountTitle</th>
                    <th>accountStatus</th>
                    <th>currency</th>
                    <th>type</th>
                    <th>tradingType</th>
                    <th>clearingStatus</th>
                </tr>
            </thead>
            <tbody>
                {accounts.map(account =>
                    <tr key={account.accountId}>

                        <td>{account.accountId}</td>
                        <td>{account.accountTitle}</td>
                        <td>{account.accountStatus}</td>
                        <td>{account.currency}</td>
                        <td>{account.type}</td>
                        <td>{account.tradingType}</td>
                        <td>{account.clearingStatus}</td>

                    </tr>
                )}
            </tbody>
        </table>;

    return (
        <div>
            <h1 id="tabelLabel">Account Info</h1>
            <p>This component demonstrates fetching data from the server.</p>
            {contents}
        </div>
    );

    async function populateAccountData() {
        const response = await fetch('weatherforecast');
        const data = await response.json();
        setAccounts(data);
    }
}

export default App;